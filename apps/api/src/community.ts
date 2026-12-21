import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  CommunitySlug, CommunityView, CreateReplyBody, FeedPage, JobsPage, MyCompany, PageQuery, PostView, RepliesPage, ReplyView,
} from "@relay/contracts";
import { decodeCursor, encodeCursor } from "@relay/domain";
import { and, desc, eq, inArray, lt, or, schema, sql, type Db } from "@relay/db";
import { notify } from "@relay/notify";
import { ownProfile } from "./members.js";
import { connectedTo, headlineFor, notBlocked, notMuted, readablePost, viewPosts } from "./posts.js";

const { communities, communityMembers, companies, companyStaff, jobs, posts, profiles, reactions, replies } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const signInFirst = { error: "sign_in_required" };
const notFound = { error: "not_found" };
const Done = z.object({ ok: z.literal(true) });
const done = { ok: true as const };

interface Opts { db: Db; viewerId: (req: FastifyRequest) => Promise<string | null> }

/** Profession networks, replies, helpful marks and the answer an asker selects. */
export const communityRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, viewerId }) => {
  const readCommunities = (viewer: string | null, slug?: string) =>
    db.select({
      slug: communities.slug, name: communities.name, nameAr: communities.nameAr, about: communities.about, aboutAr: communities.aboutAr,
      members: sql<number>`count(${communityMembers.userId})::int`,
      isMember: sql<boolean>`coalesce(bool_or(${communityMembers.userId} = ${viewer}::uuid), false)`,
    }).from(communities).leftJoin(communityMembers, eq(communityMembers.communityId, communities.id))
      .where(slug ? eq(communities.slug, slug) : undefined).groupBy(communities.id).orderBy(communities.name);

  app.get("/v1/communities", { schema: { response: { 200: z.array(CommunityView) } } }, async (req) => readCommunities(await viewerId(req)));

  const slugParams = z.object({ slug: CommunitySlug });

  app.get("/v1/communities/:slug", { schema: { params: slugParams, response: { 200: CommunityView, ...errors } } }, async (req, reply) => {
    const [c] = await readCommunities(await viewerId(req), req.params.slug);
    return c ?? reply.code(404).send(notFound);
  });

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/communities/:slug/membership",
      schema: { params: slugParams, response: { 200: Done, ...errors } },
      async handler(req, reply) {
        const userId = await viewerId(req);
        if (!userId) return reply.code(401).send(signInFirst);
        const [c] = await db.select({ id: communities.id }).from(communities).where(eq(communities.slug, req.params.slug));
        if (!c) return reply.code(404).send(notFound);
        if (method === "PUT") await db.insert(communityMembers).values({ communityId: c.id, userId }).onConflictDoNothing();
        else await db.delete(communityMembers).where(and(eq(communityMembers.communityId, c.id), eq(communityMembers.userId, userId)));
        return done;
      },
    });
  }

  app.get(
    "/v1/communities/:slug/posts",
    { schema: { params: slugParams, querystring: PageQuery, response: { 200: FeedPage, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      let cursor;
      try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
      const [c] = await db.select({ id: communities.id }).from(communities).where(eq(communities.slug, req.params.slug));
      if (!c) return reply.code(404).send(notFound);
      const at = cursor && new Date(cursor.createdAt);
      const rows = await db.select({ p: posts, author: profiles, connected: connectedTo(viewer, posts.authorId) }).from(posts)
        .innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(
          eq(posts.communityId, c.id), eq(posts.state, "published"),
          inArray(posts.audience, viewer ? ["everyone", "members"] : ["everyone"]),
          notBlocked(viewer, posts.authorId), notMuted(viewer),
          cursor && at ? or(lt(posts.createdAt, at), and(eq(posts.createdAt, at), lt(posts.id, cursor.id))) : undefined,
        )).orderBy(desc(posts.createdAt), desc(posts.id)).limit(req.query.limit + 1);
      const shown = rows.slice(0, req.query.limit);
      const last = shown.at(-1);
      return {
        items: await viewPosts(db, shown, viewer),
        nextCursor: rows.length > shown.length && last ? encodeCursor({ createdAt: last.p.createdAt.toISOString(), id: last.p.id }) : null,
      };
    },
  );

  const idParams = z.object({ id: z.uuid() });

  type ReplyRow = { r: typeof replies.$inferSelect; author: typeof profiles.$inferSelect; connected: boolean };
  const viewReply = ({ r, author, connected }: ReplyRow, viewer: string | null, selected: string | null) => ({
    id: r.id, body: r.body, authorName: author.displayName, authorHandle: author.handle, authorHeadline: headlineFor(author, viewer, connected),
    isMine: r.authorId === viewer, isSelected: r.id === selected, createdAt: r.createdAt.toISOString(),
  });

  /** Oldest first, so a discussion reads downwards. */
  app.get(
    "/v1/posts/:id/replies",
    { schema: { params: idParams, querystring: PageQuery, response: { 200: RepliesPage, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      let cursor;
      try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
      const found = await readablePost(db, req.params.id, viewer);
      if (!found) return reply.code(404).send(notFound);
      const rows = await db.select({ r: replies, author: profiles, connected: connectedTo(viewer, replies.authorId) }).from(replies)
        .innerJoin(profiles, eq(profiles.userId, replies.authorId))
        .where(and(
          eq(replies.postId, found.p.id), eq(replies.state, "published"), notBlocked(viewer, replies.authorId),
          cursor ? sql`(${replies.createdAt}, ${replies.id}) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)` : undefined,
        )).orderBy(replies.createdAt, replies.id).limit(req.query.limit + 1);
      const shown = rows.slice(0, req.query.limit);
      const last = shown.at(-1);
      return {
        items: shown.map((row) => viewReply(row, viewer, found.p.selectedReplyId)),
        nextCursor: rows.length > shown.length && last ? encodeCursor({ createdAt: last.r.createdAt.toISOString(), id: last.r.id }) : null,
      };
    },
  );

  app.post(
    "/v1/posts/:id/replies",
    { schema: { params: idParams, body: CreateReplyBody, response: { 201: ReplyView, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send(signInFirst);
      const found = await readablePost(db, req.params.id, actor);
      if (!found) return reply.code(404).send(notFound);
      const author = await ownProfile(db, actor);
      await db.transaction(async (tx) => {
        const added = await tx.insert(replies).values({ ...req.body, postId: found.p.id, authorId: actor })
          .onConflictDoNothing({ target: replies.id }).returning({ id: replies.id });
        if (added.length) await tx.update(posts).set({ replyCount: sql`${posts.replyCount} + 1` }).where(eq(posts.id, found.p.id));
      });
      const [r] = await db.select().from(replies)
        .where(and(eq(replies.id, req.body.id), eq(replies.authorId, actor), eq(replies.postId, found.p.id), eq(replies.state, "published")));
      if (!r) return reply.code(409).send({ error: "reply_id_used" });
      await notify(db, { userId: found.p.authorId, kind: "reply", actorId: actor, subjectId: found.p.id, dedupeKey: `reply:${r.id}` });
      return reply.code(201).send(viewReply({ r, author, connected: false }, actor, found.p.selectedReplyId));
    },
  );

  app.delete("/v1/replies/:id", { schema: { params: idParams, response: { 200: Done, ...errors } } }, async (req, reply) => {
    const actor = await viewerId(req);
    if (!actor) return reply.code(401).send(signInFirst);
    const removed = await db.transaction(async (tx) => {
      const [r] = await tx.update(replies).set({ state: "removed", updatedAt: new Date() })
        .where(and(eq(replies.id, req.params.id), eq(replies.authorId, actor), eq(replies.state, "published")))
        .returning({ id: replies.id, postId: replies.postId });
      // The "selected by the asker" label never outlives the answer it was given to.
      if (r) {
        await tx.update(posts).set({
          replyCount: sql`greatest(${posts.replyCount} - 1, 0)`,
          selectedReplyId: sql`nullif(${posts.selectedReplyId}, ${r.id}::uuid)`,
        }).where(eq(posts.id, r.postId));
      }
      return r;
    });
    return removed ? done : reply.code(404).send(notFound);
  });

  /** Null clears the choice. Only the asker may choose, and only another member's reply to that question. */
  app.put(
    "/v1/posts/:id/answer",
    { schema: { params: idParams, body: z.object({ replyId: z.uuid().nullable() }), response: { 200: Done, ...errors } } },
    async (req, reply) => {
      const actor = await viewerId(req);
      if (!actor) return reply.code(401).send(signInFirst);
      const { replyId } = req.body;
      const chosen = await db.transaction(async (tx) => {
        let author: string | null = null;
        if (replyId) {
          // Locked, so the reply cannot be deleted between this check and the update.
          const [r] = await tx.select().from(replies)
            .where(and(eq(replies.id, replyId), eq(replies.postId, req.params.id), eq(replies.state, "published"))).for("update");
          if (!r || r.authorId === actor) return null;
          author = r.authorId;
        }
        const changed = await tx.update(posts).set({ selectedReplyId: replyId })
          .where(and(eq(posts.id, req.params.id), eq(posts.authorId, actor), eq(posts.kind, "question"), eq(posts.state, "published")))
          .returning({ id: posts.id });
        return changed.length ? { author } : null;
      });
      if (!chosen) return reply.code(404).send(notFound);
      if (chosen.author) {
        await notify(db, { userId: chosen.author, kind: "answer_selected", actorId: actor, subjectId: req.params.id, dedupeKey: `answer_selected:${replyId}` });
      }
      return done;
    },
  );

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/posts/:id/helpful",
      schema: { params: idParams, response: { 200: PostView, ...errors } },
      async handler(req, reply) {
        const userId = await viewerId(req);
        if (!userId) return reply.code(401).send(signInFirst);
        const found = await readablePost(db, req.params.id, userId);
        if (!found) return reply.code(404).send(notFound);
        const mark = { postId: found.p.id, userId, kind: "helpful" as const };
        if (method === "PUT") await db.insert(reactions).values(mark).onConflictDoNothing();
        else await db.delete(reactions).where(and(eq(reactions.postId, mark.postId), eq(reactions.userId, userId), eq(reactions.kind, mark.kind)));
        return (await viewPosts(db, [found], userId))[0]!;
      },
    });
  }

  app.get("/v1/me/companies", { schema: { response: { 200: z.array(MyCompany), ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    const rows = await db.select({ slug: companies.slug, name: companies.name, role: companyStaff.role }).from(companyStaff)
      .innerJoin(companies, eq(companies.id, companyStaff.companyId)).where(eq(companyStaff.userId, userId)).orderBy(companies.name);
    return rows.map((r) => ({ ...r, canPostJobs: r.role !== "editor" }));
  });

  /** Open jobs for everyone. The company's own staff also see those in review or closed. */
  app.get(
    "/v1/companies/:slug/jobs",
    { schema: { params: z.object({ slug: z.string().max(60) }), response: { 200: JobsPage, ...errors } } },
    async (req, reply) => {
      const viewer = await viewerId(req);
      const [c] = await db.select().from(companies).where(eq(sql`lower(${companies.slug})`, req.params.slug.toLowerCase()));
      if (!c) return reply.code(404).send(notFound);
      const [staff] = viewer
        ? await db.select({ role: companyStaff.role }).from(companyStaff).where(and(eq(companyStaff.companyId, c.id), eq(companyStaff.userId, viewer)))
        : [];
      const rows = await db.select().from(jobs)
        .where(and(eq(jobs.companyId, c.id), staff ? undefined : eq(jobs.state, "open")))
        .orderBy(desc(jobs.createdAt), desc(jobs.id)).limit(100);
      return {
        items: rows.map((j) => ({
          id: j.id, company: { slug: c.slug, name: c.name, verified: c.verification === "verified" },
          title: j.title, description: j.description, location: j.location, workMode: j.workMode,
          pay: { min: j.payMin, max: j.payMax, currency: j.payCurrency, period: j.payPeriod },
          state: j.state, publishedAt: j.publishedAt?.toISOString() ?? null,
        })),
        nextCursor: null,
      };
    },
  );
};
