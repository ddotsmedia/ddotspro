import { createHash } from "node:crypto";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { CreatePostBody, FeedPage, FeedQuery, Me, PageQuery, PostView, PublicProfile, UpdateProfileBody, type Audience } from "@relay/contracts";
import { canSee, decodeCursor, encodeCursor, type FeedCursor } from "@relay/domain";
import { and, desc, eq, inArray, lt, or, schema, type Db } from "@relay/db";
import { searchFromEnv, sync, type Kind, type SearchIndex } from "@relay/search";
import websocket from "@fastify/websocket";
import { ageCheckRoutes, sandboxProvider } from "./age-check.js";
import { filesFromEnv, type FileStore } from "./files.js";
import { hiringRoutes } from "./hiring.js";
import { safetyRoutes } from "./safety.js";
import { notificationRoutes } from "./notifications.js";
import { socialRoutes } from "./social.js";
import { communityRoutes } from "./community.js";
import { careerRoutes } from "./career.js";
import { connectedTo, notBlocked, notMuted, readablePost, viewPosts, type FoundPost } from "./posts.js";
import { workRoutes } from "./work.js";
import { createAuth, mountAuth, viewerId as sessionViewer } from "./auth.js";
import { findByHandle, isDuplicate, ownProfile, profileFor, relationship, type Relation } from "./members.js";

const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const signInFirst = { error: "sign_in_required" };
const notFound = { error: "not_found" };

const { communities, communityMembers, follows, idempotencyKeys, moderators, posts, profiles, users } = schema;

export function buildApp(db: Db, search: SearchIndex = searchFromEnv(), files: FileStore = filesFromEnv()) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  /** Private and removed records must leave search at once; the worker's reindex repairs a failure. */
  const reindex = (kind: Kind, id: string) =>
    sync(db, search, kind, id).catch((err: unknown) => app.log.warn({ err, kind, id }, "search sync failed"));
  // A new member can be found at once, not only after their first edit.
  const auth = createAuth(db, async (userId) => {
    try {
      await ownProfile(db, userId);
      await reindex("person", userId);
    } catch (err) {
      app.log.warn({ err }, "new profile not ready");
    }
  });
  const viewerId = (req: Parameters<typeof sessionViewer>[1]) => sessionViewer(auth, req);
  mountAuth(app, auth);
  /** A suspended member can still sign in, read, and appeal, but changes nothing else. */
  app.addHook("preHandler", async (req, reply) => {
    if (req.method === "GET" || req.url.startsWith("/v1/auth/") || req.url.endsWith("/appeal")) return;
    const viewer = await viewerId(req);
    if (!viewer) return;
    const [user] = await db.select({ state: users.state }).from(users).where(eq(users.id, viewer)).limit(1);
    if (user?.state === "suspended") return reply.code(403).send({ error: "account_suspended" });
  });
  app.register(workRoutes, { db, viewerId, search });
  app.register(websocket);
  app.register(socialRoutes, { db, viewerId });
  app.register(notificationRoutes, { db, viewerId });
  app.register(hiringRoutes, { db, viewerId, files });
  app.register(safetyRoutes, { db, viewerId, search });
  // Real providers are added per launch country; the sandbox never runs in production.
  app.register(ageCheckRoutes, { db, viewerId, providers: process.env.NODE_ENV === "production" ? [] : [sandboxProvider()] });
  app.register(communityRoutes, { db, viewerId });
  app.register(careerRoutes, { db, viewerId, reindexPerson: (id) => reindex("person", id) });

  app.get("/v1/health", async () => ({ ok: true }));

  const noRelation: Relation = { isConnected: false, isBlocked: false, isFollowing: false, isRecruiter: false };

  async function viewMe(userId: string) {
    const p = await ownProfile(db, userId);
    const [[user], [moderates]] = await Promise.all([
      db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1),
      db.select({ scope: moderators.scope }).from(moderators).where(eq(moderators.userId, userId)).limit(1),
    ]);
    return {
      userId,
      email: user!.email,
      profile: profileFor(p, userId, noRelation),
      isModerator: Boolean(moderates),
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

  const olderThan = (cursor: FeedCursor) => {
    const at = new Date(cursor.createdAt);
    return or(lt(posts.createdAt, at), and(eq(posts.createdAt, at), lt(posts.id, cursor.id)))!;
  };
  const toPage = async (rows: FoundPost[], limit: number, viewer: string | null) => {
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: await viewPosts(db, shown, viewer),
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
      return toPage(rows.map(({ p }) => ({ p, author, connected: rel.isConnected })), req.query.limit, viewer);
    },
  );

  const idParams = z.object({ id: z.uuid() });

  app.get(
    "/v1/posts/:id",
    { schema: { params: idParams, response: { 200: PostView, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      const found = await readablePost(db, req.params.id, viewer);
      return found ? (await viewPosts(db, [found], viewer))[0]! : reply.code(404).send(notFound);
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
      const { community, ...content } = req.body;
      let communityId: string | null = null;
      if (community) {
        const [joined] = await db.select({ id: communities.id }).from(communities)
          .innerJoin(communityMembers, and(eq(communityMembers.communityId, communities.id), eq(communityMembers.userId, actor)))
          .where(eq(communities.slug, community));
        if (!joined) return reply.code(409).send({ error: "join_first" });
        communityId = joined.id;
      }
      try {
        const view = await db.transaction(async (tx) => {
          const [row] = await tx.insert(posts).values({ authorId: actor, communityId, ...content }).returning();
          const out = (await viewPosts(tx, [{ p: row!, author, connected: false }], actor))[0]!;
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
      const conds = [
        eq(posts.state, "published"),
        inArray(posts.audience, ["everyone", "members"]),
        notBlocked(actor, posts.authorId)!,
        notMuted(actor)!,
      ];
      if (req.query.tab === "following") conds.push(or(eq(posts.authorId, actor), inArray(posts.authorId, followed))!);
      if (cursor) conds.push(olderThan(cursor));
      const rows = await db
        .select({ p: posts, author: profiles, connected: connectedTo(actor, posts.authorId) })
        .from(posts)
        .innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(...conds))
        .orderBy(desc(posts.createdAt), desc(posts.id))
        .limit(req.query.limit + 1);
      return toPage(rows, req.query.limit, actor);
    },
  );

  return app;
}
