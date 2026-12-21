import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, ne, schema, type Db } from "@relay/db";
import { notify } from "@relay/notify";
import { sync, type SearchIndex } from "@relay/search";

const { appeals, emailOutbox, jobs, moderationActions, moderators, notifications, posts, replies, reports, users } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const Target = z.enum(["post", "reply", "profile", "job"]);
type Target = z.infer<typeof Target>;
const id = z.object({ id: z.uuid() });

interface Opts { db: Db; search: SearchIndex; viewerId: (req: FastifyRequest) => Promise<string | null> }

export const safetyRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, search, viewerId }) => {
  const signIn = { error: "sign_in_required" }, notFound = { error: "not_found" }, denied = { error: "not_allowed" };

  /** Scopes the viewer moderates; "global" moderators see every scope. */
  async function scopesOf(viewer: string | null) {
    if (!viewer) return [];
    return (await db.select({ scope: moderators.scope }).from(moderators).where(eq(moderators.userId, viewer))).map((r) => r.scope);
  }
  const canModerate = (scopes: string[], scope: string) => scopes.includes("global") || scopes.includes(scope);

  /** The member responsible for a piece of content, or null when it does not exist. */
  async function ownerOf(kind: Target, targetId: string): Promise<string | null> {
    switch (kind) {
      case "post": return (await db.select({ o: posts.authorId }).from(posts).where(eq(posts.id, targetId)).limit(1))[0]?.o ?? null;
      case "reply": return (await db.select({ o: replies.authorId }).from(replies).where(eq(replies.id, targetId)).limit(1))[0]?.o ?? null;
      case "job": return (await db.select({ o: jobs.postedBy }).from(jobs).where(eq(jobs.id, targetId)).limit(1))[0]?.o ?? null;
      case "profile": return (await db.select({ o: users.id }).from(users).where(eq(users.id, targetId)).limit(1))[0]?.o ?? null;
    }
  }

  /**
   * Applies or reverses a removal. Removed content leaves feeds (state), search (resync) and
   * any queued email or notification about it.
   */
  async function setRemoved(kind: Target, targetId: string, removed: boolean) {
    switch (kind) {
      case "post":
        await db.update(posts).set({ state: removed ? "removed" : "published" }).where(eq(posts.id, targetId));
        await sync(db, search, "post", targetId);
        break;
      case "reply":
        await db.update(replies).set({ state: removed ? "removed" : "published" }).where(eq(replies.id, targetId));
        break;
      case "job":
        await db.update(jobs).set({ state: removed ? "removed" : "open", updatedAt: new Date() }).where(eq(jobs.id, targetId));
        await sync(db, search, "job", targetId);
        break;
      case "profile":
        await db.update(users).set({ state: removed ? "suspended" : "active" }).where(eq(users.id, targetId));
        await sync(db, search, "person", targetId);
        break;
    }
    if (removed) {
      await db.update(emailOutbox).set({ cancelledAt: new Date() })
        .where(and(eq(emailOutbox.subjectId, targetId), isNull(emailOutbox.sentAt), isNull(emailOutbox.cancelledAt)));
      await db.delete(notifications).where(and(eq(notifications.subjectId, targetId), ne(notifications.kind, "moderation")));
    }
  }

  app.post("/v1/reports", {
    schema: {
      body: z.object({ targetKind: Target, targetId: z.uuid(), reason: z.enum(schema.reportReason.enumValues), details: z.string().trim().max(2_000).optional(), scope: z.string().max(64).default("global") }),
      response: { 202: z.null(), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    if (!(await ownerOf(req.body.targetKind, req.body.targetId))) return reply.code(404).send(notFound);
    await db.insert(reports).values({ reporterId: viewer, ...req.body }).onConflictDoNothing();
    return reply.code(202).send(null);
  });

  const QueueItem = z.object({ targetKind: Target, targetId: z.string(), scope: z.string(), reports: z.number(), reasons: z.array(z.string()), firstReportedAt: z.string() });
  /** Open reports grouped by target, oldest first, limited to the scopes the viewer moderates. */
  app.get("/v1/moderation/queue", { schema: { response: { 200: z.object({ items: z.array(QueueItem) }), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const scopes = await scopesOf(viewer);
    if (!scopes.length) return reply.code(403).send(denied);
    const rows = await db.select().from(reports)
      .where(scopes.includes("global") ? eq(reports.state, "open") : and(eq(reports.state, "open"), inArray(reports.scope, scopes)))
      .orderBy(asc(reports.createdAt)).limit(1000);
    const grouped = new Map<string, z.infer<typeof QueueItem>>();
    for (const r of rows) {
      const key = `${r.targetKind}:${r.targetId}`;
      const g = grouped.get(key) ?? { targetKind: r.targetKind, targetId: r.targetId, scope: r.scope, reports: 0, reasons: [], firstReportedAt: r.createdAt.toISOString() };
      g.reports++;
      if (!g.reasons.includes(r.reason)) g.reasons.push(r.reason);
      grouped.set(key, g);
    }
    return { items: [...grouped.values()].slice(0, 100) };
  });

  app.post("/v1/moderation/decisions", {
    schema: {
      body: z.object({ targetKind: Target, targetId: z.uuid(), action: z.enum(["remove", "dismiss"]), reason: z.string().trim().min(3).max(1_000) }),
      response: { 201: z.object({ actionId: z.string() }), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const { targetKind, targetId, action, reason } = req.body;
    const open = await db.select().from(reports).where(and(eq(reports.targetKind, targetKind), eq(reports.targetId, targetId), eq(reports.state, "open")));
    const scopes = await scopesOf(viewer);
    const scope = open[0]?.scope ?? "global";
    if (!canModerate(scopes, scope) || open.some((r) => !canModerate(scopes, r.scope))) return reply.code(403).send(denied);
    const owner = await ownerOf(targetKind, targetId);
    if (!owner) return reply.code(404).send(notFound);
    const [a] = await db.insert(moderationActions).values({ moderatorId: viewer, action, targetKind, targetId, ownerId: owner, reason, scope }).returning({ id: moderationActions.id });
    await db.update(reports).set({ state: action === "remove" ? "actioned" : "dismissed" })
      .where(and(eq(reports.targetKind, targetKind), eq(reports.targetId, targetId), eq(reports.state, "open")));
    if (action === "remove") {
      await setRemoved(targetKind, targetId, true);
      await notify(db, { userId: owner, kind: "moderation", subjectId: a!.id, dedupeKey: `moderation:${a!.id}` });
    }
    return reply.code(201).send({ actionId: a!.id });
  });

  app.post("/v1/moderation/actions/:id/appeal", {
    schema: { params: id, body: z.object({ body: z.string().trim().min(10).max(3_000) }), response: { 201: z.object({ id: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [a] = await db.select().from(moderationActions).where(and(eq(moderationActions.id, req.params.id), eq(moderationActions.ownerId, viewer), eq(moderationActions.action, "remove"))).limit(1);
    if (!a) return reply.code(404).send(notFound);
    const [ap] = await db.insert(appeals).values({ actionId: a.id, appellantId: viewer, body: req.body.body }).onConflictDoNothing().returning({ id: appeals.id });
    return ap ? reply.code(201).send(ap) : reply.code(409).send({ error: "already_appealed" });
  });

  app.get("/v1/moderation/appeals", {
    schema: { response: { 200: z.object({ items: z.array(z.object({ id: z.string(), actionId: z.string(), targetKind: Target, targetId: z.string(), body: z.string(), originalReason: z.string(), createdAt: z.string() })) }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    const scopes = await scopesOf(viewer);
    if (!viewer || !scopes.length) return reply.code(viewer ? 403 : 401).send(viewer ? denied : signIn);
    const rows = await db.select({ ap: appeals, a: moderationActions }).from(appeals).innerJoin(moderationActions, eq(moderationActions.id, appeals.actionId))
      .where(eq(appeals.state, "open")).orderBy(asc(appeals.createdAt)).limit(100);
    return {
      items: rows.filter(({ a }) => canModerate(scopes, a.scope) && a.moderatorId !== viewer).map(({ ap, a }) => ({
        id: ap.id, actionId: a.id, targetKind: a.targetKind, targetId: a.targetId, body: ap.body, originalReason: a.reason, createdAt: ap.createdAt.toISOString(),
      })),
    };
  });

  /** A second moderator decides; overturning restores the content and is itself logged. */
  app.post("/v1/moderation/appeals/:id/decide", {
    schema: { params: id, body: z.object({ outcome: z.enum(["upheld", "overturned"]), reason: z.string().trim().min(3).max(1_000) }), response: { 200: z.object({ state: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [row] = await db.select({ ap: appeals, a: moderationActions }).from(appeals).innerJoin(moderationActions, eq(moderationActions.id, appeals.actionId)).where(eq(appeals.id, req.params.id)).limit(1);
    if (!row) return reply.code(404).send(notFound);
    if (!canModerate(await scopesOf(viewer), row.a.scope)) return reply.code(403).send(denied);
    if (row.a.moderatorId === viewer) return reply.code(409).send({ error: "needs_different_moderator" });
    if (row.ap.state !== "open") return reply.code(409).send({ error: "already_decided" });
    await db.update(appeals).set({ state: req.body.outcome, decidedBy: viewer, decidedAt: new Date() }).where(eq(appeals.id, row.ap.id));
    if (req.body.outcome === "overturned") {
      await db.insert(moderationActions).values({ moderatorId: viewer, action: "restore", targetKind: row.a.targetKind, targetId: row.a.targetId, ownerId: row.a.ownerId, reason: req.body.reason, scope: row.a.scope });
      await setRemoved(row.a.targetKind, row.a.targetId, false);
    }
    if (row.a.ownerId) await notify(db, { userId: row.a.ownerId, kind: "moderation", subjectId: row.ap.id, dedupeKey: `appeal:${row.ap.id}` });
    return { state: req.body.outcome };
  });

  app.get("/v1/moderation/audit", {
    schema: { response: { 200: z.object({ items: z.array(z.object({ id: z.string(), moderatorId: z.string(), action: z.string(), targetKind: Target, targetId: z.string(), reason: z.string(), scope: z.string(), createdAt: z.string() })) }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const scopes = await scopesOf(viewer);
    if (!scopes.length) return reply.code(403).send(denied);
    const rows = await db.select().from(moderationActions)
      .where(scopes.includes("global") ? undefined : inArray(moderationActions.scope, scopes))
      .orderBy(desc(moderationActions.createdAt)).limit(200);
    return { items: rows.map((a) => ({ id: a.id, moderatorId: a.moderatorId, action: a.action, targetKind: a.targetKind, targetId: a.targetId, reason: a.reason, scope: a.scope, createdAt: a.createdAt.toISOString() })) };
  });
};
