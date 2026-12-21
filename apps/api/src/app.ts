import { createHash } from "node:crypto";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { CreatePostBody, FeedPage, FeedQuery, PostView, PublicProfile } from "@relay/contracts";
import { canSee, decodeCursor, encodeCursor } from "@relay/domain";
import { and, desc, eq, inArray, lt, or, schema, sql, type Db } from "@relay/db";
import { searchFromEnv, type SearchIndex } from "@relay/search";
import { workRoutes } from "./work.js";
import { createAuth, mountAuth, viewerId as sessionViewer } from "./auth.js";

const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 404: ErrorBody, 409: ErrorBody };

const { blocks, connections, follows, idempotencyKeys, posts, profiles } = schema;

export function buildApp(db: Db, search: SearchIndex = searchFromEnv()) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  const auth = createAuth(db);
  const viewerId = (req: Parameters<typeof sessionViewer>[1]) => sessionViewer(auth, req);
  mountAuth(app, auth);
  app.register(workRoutes, { db, viewerId, search });

  app.get("/v1/health", async () => ({ ok: true }));

  app.get(
    "/v1/me",
    { schema: { response: { 200: z.object({ userId: z.string() }), ...errors } } },
    async (req, reply) => {
      const userId = await viewerId(req);
      return userId ? { userId } : reply.code(401).send({ error: "sign_in_required" });
    },
  );

  async function relationship(a: string | null, b: string) {
    if (!a || a === b) return { isConnected: false, isBlocked: false };
    const [low, high] = a < b ? [a, b] : [b, a];
    const [blocked] = await db.select({ x: sql`1` }).from(blocks).where(
      or(and(eq(blocks.blockerId, a), eq(blocks.blockedId, b)), and(eq(blocks.blockerId, b), eq(blocks.blockedId, a))),
    ).limit(1);
    const [conn] = await db.select({ x: sql`1` }).from(connections).where(
      and(eq(connections.userLow, low), eq(connections.userHigh, high), eq(connections.state, "accepted")),
    ).limit(1);
    return { isConnected: Boolean(conn), isBlocked: Boolean(blocked) };
  }

  app.get(
    "/v1/profiles/:handle",
    { schema: { params: z.object({ handle: z.string() }), response: { 200: PublicProfile, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      const [p] = await db.select().from(profiles).where(eq(sql`lower(${profiles.handle})`, req.params.handle.toLowerCase())).limit(1);
      if (!p) return reply.code(404).send({ error: "not_found" });
      const rel = await relationship(viewer, p.userId);
      // A blocked viewer gets the same answer as for a profile that does not exist.
      if (rel.isBlocked) return reply.code(404).send({ error: "not_found" });
      const v = { userId: viewer };
      return {
        handle: p.handle,
        displayName: p.displayName,
        headline: canSee(p.headlineAudience, p.userId, v, rel) ? p.headline : null,
        location: canSee(p.locationAudience, p.userId, v, rel) ? p.location : null,
        openToWork: canSee(p.openToWorkAudience, p.userId, v, rel) ? p.openToWork : null,
      };
    },
  );

  app.post(
    "/v1/posts",
    { schema: { body: CreatePostBody, response: { 201: PostView, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send({ error: "sign_in_required" });
      const key = req.headers["idempotency-key"];
      const digest = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
      if (typeof key === "string" && key.length > 0) {
        const [prev] = await db.select().from(idempotencyKeys).where(
          and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, "create_post"), eq(idempotencyKeys.key, key)),
        ).limit(1);
        if (prev) {
          if (prev.requestDigest !== digest) return reply.code(409).send({ error: "idempotency_key_reused" });
          return reply.code(201).send(JSON.parse(prev.responseBody));
        }
      }
      const view = await db.transaction(async (tx) => {
        const [row] = await tx.insert(posts).values({ authorId: actor, ...req.body }).returning();
        const [author] = await tx.select().from(profiles).where(eq(profiles.userId, actor)).limit(1);
        if (!row || !author) throw new Error("Author has no profile");
        const out = {
          id: row.id, authorId: actor, authorName: author.displayName, authorHandle: author.handle,
          kind: row.kind, title: row.title, body: row.body, aiAssisted: row.aiAssisted, createdAt: row.createdAt.toISOString(),
        };
        if (typeof key === "string" && key.length > 0) {
          await tx.insert(idempotencyKeys).values({
            actorId: actor, action: "create_post", key, requestDigest: digest, responseStatus: 201, responseBody: JSON.stringify(out),
          });
        }
        return out;
      });
      return reply.code(201).send(view);
    },
  );

  app.get(
    "/v1/feed",
    { schema: { querystring: FeedQuery, response: { 200: FeedPage, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send({ error: "sign_in_required" });
      let cursor;
      try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
      const followed = db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, actor));
      const blockedOut = db.select({ id: blocks.blockedId }).from(blocks).where(eq(blocks.blockerId, actor));
      const blockedIn = db.select({ id: blocks.blockerId }).from(blocks).where(eq(blocks.blockedId, actor));
      const conds = [
        eq(posts.state, "published"),
        inArray(posts.audience, ["everyone", "members"]),
        sql`${posts.authorId} not in (${blockedOut}) and ${posts.authorId} not in (${blockedIn})`,
      ];
      if (req.query.tab === "following") conds.push(or(eq(posts.authorId, actor), inArray(posts.authorId, followed))!);
      if (cursor) {
        const at = new Date(cursor.createdAt);
        conds.push(or(lt(posts.createdAt, at), and(eq(posts.createdAt, at), lt(posts.id, cursor.id)))!);
      }
      const rows = await db
        .select({ p: posts, name: profiles.displayName, handle: profiles.handle })
        .from(posts)
        .innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(...conds))
        .orderBy(desc(posts.createdAt), desc(posts.id))
        .limit(req.query.limit + 1);
      const page = rows.slice(0, req.query.limit);
      const last = page.at(-1);
      return {
        items: page.map(({ p, name, handle }) => ({
          id: p.id, authorId: p.authorId, authorName: name, authorHandle: handle, kind: p.kind,
          title: p.title, body: p.body, aiAssisted: p.aiAssisted, createdAt: p.createdAt.toISOString(),
        })),
        nextCursor: rows.length > req.query.limit && last ? encodeCursor({ createdAt: last.p.createdAt.toISOString(), id: last.p.id }) : null,
      };
    },
  );

  return app;
}
