import { createHash } from "node:crypto";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { CreatePostBody, FeedPage, FeedQuery, Me, PageQuery, PostView, PublicProfile, UpdateProfileBody, type Audience } from "@relay/contracts";
import { canSee, decodeCursor, encodeCursor, type FeedCursor } from "@relay/domain";
import { and, desc, eq, inArray, lt, or, schema, sql, type Db } from "@relay/db";
import { searchFromEnv, sync, type Kind, type SearchIndex } from "@relay/search";
import websocket from "@fastify/websocket";
import { ageCheckRoutes, sandboxProvider } from "./age-check.js";
import { hiringRoutes } from "./hiring.js";
import { safetyRoutes } from "./safety.js";
import { notificationRoutes } from "./notifications.js";
import { socialRoutes } from "./social.js";
import { workRoutes } from "./work.js";
import { createAuth, mountAuth, viewerId as sessionViewer } from "./auth.js";
import { findByHandle, isDuplicate, ownProfile, profileFor, relationship, type ProfileRow, type Relation } from "./members.js";

const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const signInFirst = { error: "sign_in_required" };
const notFound = { error: "not_found" };

const { blocks, connections, follows, idempotencyKeys, posts, profiles, users } = schema;

export function buildApp(db: Db, search: SearchIndex = searchFromEnv()) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  const auth = createAuth(db);
  const viewerId = (req: Parameters<typeof sessionViewer>[1]) => sessionViewer(auth, req);
  mountAuth(app, auth);
  app.register(workRoutes, { db, viewerId, search });
  app.register(websocket);
  app.register(socialRoutes, { db, viewerId });
  app.register(notificationRoutes, { db, viewerId });
  app.register(hiringRoutes, { db, viewerId });
  app.register(safetyRoutes, { db, viewerId, search });
  // Real providers are added per launch country; the sandbox never runs in production.
  app.register(ageCheckRoutes, { db, viewerId, providers: process.env.NODE_ENV === "production" ? [] : [sandboxProvider()] });

  app.get("/v1/health", async () => ({ ok: true }));

  /** Private and removed records must leave search at once; the worker's reindex repairs a failure. */
  const reindex = (kind: Kind, id: string) =>
    sync(db, search, kind, id).catch((err: unknown) => app.log.warn({ err, kind, id }, "search sync failed"));

  const noRelation: Relation = { isConnected: false, isBlocked: false, isFollowing: false };

  async function viewMe(userId: string) {
    const p = await ownProfile(db, userId);
    const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    return {
      userId,
      email: user!.email,
      profile: profileFor(p, userId, noRelation),
      audiences: { headline: p.headlineAudience, about: p.aboutAudience, location: p.locationAudience, openToWork: p.openToWorkAudience },
    };
  }

  app.get("/v1/me", { schema: { response: { 200: Me, ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    return userId ? viewMe(userId) : reply.code(401).send(signInFirst);
  });

  app.patch(
    "/v1/me/profile",
    { schema: { body: UpdateProfileBody, response: { 200: Me, ...errors } } },
    async (req, reply) => {
      const userId = await viewerId(req);
      if (!userId) return reply.code(401).send(signInFirst);
      await ownProfile(db, userId);
      const { audiences, ...fields } = req.body;
      try {
        await db.update(profiles).set({
          ...fields,
          ...(audiences && {
            headlineAudience: audiences.headline,
            aboutAudience: audiences.about,
            locationAudience: audiences.location,
            openToWorkAudience: audiences.openToWork,
          }),
          updatedAt: new Date(),
        }).where(eq(profiles.userId, userId));
      } catch (e) {
        if (isDuplicate(e)) return reply.code(409).send({ error: "handle_taken" });
        throw e;
      }
      await reindex("person", userId);
      return viewMe(userId);
    },
  );

  /** Finds a profile for a viewer. A blocked viewer gets the same answer as for one that does not exist. */
  async function openProfile(handle: string, viewer: string | null) {
    const p = await findByHandle(db, handle);
    if (!p) return null;
    const rel = await relationship(db, viewer, p.userId);
    return rel.isBlocked ? null : { p, rel };
  }

  const handleParams = z.object({ handle: z.string().max(40) });
  /** Lets members check what people who are not signed in can see. */
  const AsGuest = z.object({ as: z.literal("guest").optional() });

  app.get(
    "/v1/profiles/:handle",
    { schema: { params: handleParams, querystring: AsGuest, response: { 200: PublicProfile, ...errors } } },
    async (req, reply) => {
      const viewer = req.query.as === "guest" ? null : await viewerId(req);
      const found = await openProfile(req.params.handle, viewer);
      return found ? profileFor(found.p, viewer, found.rel) : reply.code(404).send(notFound);
    },
  );

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/profiles/:handle/follow",
      schema: { params: handleParams, response: { 200: PublicProfile, ...errors } },
      async handler(req, reply) {
        const viewer = await viewerId(req);
        if (!viewer) return reply.code(401).send(signInFirst);
        const found = await openProfile(req.params.handle, viewer);
        if (!found) return reply.code(404).send(notFound);
        const followee = found.p.userId;
        if (followee === viewer) return reply.code(400).send({ error: "cannot_follow_yourself" });
        const isFollowing = method === "PUT";
        if (isFollowing) await db.insert(follows).values({ followerId: viewer, followeeId: followee }).onConflictDoNothing();
        else await db.delete(follows).where(and(eq(follows.followerId, viewer), eq(follows.followeeId, followee)));
        return profileFor(found.p, viewer, { ...found.rel, isFollowing });
      },
    });
  }

  type PostRow = typeof posts.$inferSelect;
  /** The headline beside a post follows the same privacy setting as the one on the profile. */
  const viewPost = (p: PostRow, author: ProfileRow, viewer: string | null, isConnected: boolean): PostView => ({
    id: p.id, authorId: p.authorId, authorName: author.displayName, authorHandle: author.handle,
    authorHeadline: canSee(author.headlineAudience, author.userId, { userId: viewer }, { isConnected, isBlocked: false }) ? author.headline : null,
    kind: p.kind, title: p.title, body: p.body, audience: p.audience, aiAssisted: p.aiAssisted,
    isMine: viewer === p.authorId, createdAt: p.createdAt.toISOString(),
  });

  const olderThan = (cursor: FeedCursor) => {
    const at = new Date(cursor.createdAt);
    return or(lt(posts.createdAt, at), and(eq(posts.createdAt, at), lt(posts.id, cursor.id)))!;
  };
  const toPage = <R extends { p: PostRow }>(rows: R[], limit: number, view: (row: R) => PostView) => {
    const last = rows.slice(0, limit).at(-1);
    return {
      items: rows.slice(0, limit).map(view),
      nextCursor: rows.length > limit && last ? encodeCursor({ createdAt: last.p.createdAt.toISOString(), id: last.p.id }) : null,
    };
  };

  app.get(
    "/v1/profiles/:handle/posts",
    { schema: { params: handleParams, querystring: PageQuery.extend(AsGuest.shape), response: { 200: FeedPage, ...errors } } },
    async (req, reply) => {
      const viewer = req.query.as === "guest" ? null : await viewerId(req);
      let cursor;
      try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
      const found = await openProfile(req.params.handle, viewer);
      if (!found) return reply.code(404).send(notFound);
      const { p: author, rel } = found;
      const all: Audience[] = ["everyone", "members", "connections", "recruiters", "only_me"];
      const rows = await db.select({ p: posts }).from(posts).where(and(
        eq(posts.authorId, author.userId),
        eq(posts.state, "published"),
        inArray(posts.audience, all.filter((a) => canSee(a, author.userId, { userId: viewer }, rel))),
        cursor ? olderThan(cursor) : undefined,
      )).orderBy(desc(posts.createdAt), desc(posts.id)).limit(req.query.limit + 1);
      return toPage(rows, req.query.limit, ({ p }) => viewPost(p, author, viewer, rel.isConnected));
    },
  );

  const idParams = z.object({ id: z.uuid() });

  app.get(
    "/v1/posts/:id",
    { schema: { params: idParams, response: { 200: PostView, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      const [row] = await db.select({ p: posts, author: profiles }).from(posts)
        .innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(eq(posts.id, req.params.id), eq(posts.state, "published"))).limit(1);
      if (!row) return reply.code(404).send(notFound);
      const rel = await relationship(db, viewer, row.p.authorId);
      if (!canSee(row.p.audience, row.p.authorId, { userId: viewer }, rel)) return reply.code(404).send(notFound);
      return viewPost(row.p, row.author, viewer, rel.isConnected);
    },
  );

  app.delete(
    "/v1/posts/:id",
    { schema: { params: idParams, response: { 200: z.object({ ok: z.literal(true) }), ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send(signInFirst);
      const removed = await db.update(posts).set({ state: "removed", updatedAt: new Date() })
        .where(and(eq(posts.id, req.params.id), eq(posts.authorId, actor), eq(posts.state, "published")))
        .returning({ id: posts.id });
      if (!removed.length) return reply.code(404).send(notFound);
      await reindex("post", req.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    "/v1/posts",
    { schema: { body: CreatePostBody, response: { 201: PostView, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send(signInFirst);
      const author = await ownProfile(db, actor);
      const key = req.headers["idempotency-key"];
      const digest = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
      const replay = async () => {
        if (typeof key !== "string" || !key) return null;
        const [prev] = await db.select().from(idempotencyKeys).where(
          and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, "create_post"), eq(idempotencyKeys.key, key)),
        ).limit(1);
        if (!prev) return null;
        return prev.requestDigest === digest
          ? reply.code(201).send(JSON.parse(prev.responseBody))
          : reply.code(409).send({ error: "idempotency_key_reused" });
      };
      const earlier = await replay();
      if (earlier) return earlier;
      try {
        const view = await db.transaction(async (tx) => {
          const [row] = await tx.insert(posts).values({ authorId: actor, ...req.body }).returning();
          const out = viewPost(row!, author, actor, false);
          if (typeof key === "string" && key) {
            await tx.insert(idempotencyKeys).values({
              actorId: actor, action: "create_post", key, requestDigest: digest, responseStatus: 201, responseBody: JSON.stringify(out),
            });
          }
          return out;
        });
        await reindex("post", view.id);
        return reply.code(201).send(view);
      } catch (e) {
        // The same request arrived twice at once: the other copy won, so return its result.
        const other = isDuplicate(e) ? await replay() : null;
        if (other) return other;
        throw e;
      }
    },
  );

  app.get(
    "/v1/feed",
    { schema: { querystring: FeedQuery, response: { 200: FeedPage, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send(signInFirst);
      let cursor;
      try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
      const followed = db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, actor));
      const blockedOut = db.select({ id: blocks.blockedId }).from(blocks).where(eq(blocks.blockerId, actor));
      const blockedIn = db.select({ id: blocks.blockerId }).from(blocks).where(eq(blocks.blockedId, actor));
      const muted = db.select({ id: schema.mutes.mutedId }).from(schema.mutes).where(eq(schema.mutes.muterId, actor));
      const connected = sql<boolean>`exists (select 1 from ${connections} where ${connections.state} = 'accepted'
        and ${connections.userLow} = least(${posts.authorId}, ${actor}::uuid)
        and ${connections.userHigh} = greatest(${posts.authorId}, ${actor}::uuid))`;
      const conds = [
        eq(posts.state, "published"),
        inArray(posts.audience, ["everyone", "members"]),
        sql`${posts.authorId} not in (${blockedOut}) and ${posts.authorId} not in (${blockedIn}) and ${posts.authorId} not in (${muted})`,
      ];
      if (req.query.tab === "following") conds.push(or(eq(posts.authorId, actor), inArray(posts.authorId, followed))!);
      if (cursor) conds.push(olderThan(cursor));
      const rows = await db
        .select({ p: posts, author: profiles, connected })
        .from(posts)
        .innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(...conds))
        .orderBy(desc(posts.createdAt), desc(posts.id))
        .limit(req.query.limit + 1);
      return toPage(rows, req.query.limit, (r) => viewPost(r.p, r.author, actor, r.connected));
    },
  );

  return app;
}
