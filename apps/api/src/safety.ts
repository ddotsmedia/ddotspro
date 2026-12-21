import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, ne, schema, sql, type Db } from "@relay/db";
import { AppealQueue, AuditLog, DecisionTarget, MyDecisions, ReportQueue, ReportTarget, StaffReviews } from "@relay/contracts";
import { notify } from "@relay/notify";
import { sync, type SearchIndex } from "@relay/search";

const {
  ageChecks, appeals, companies, companyStaff, emailOutbox, jobs, moderationActions, moderators, notifications, posts, profiles, replies, reports, users,
} = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const Target = ReportTarget;
type Target = z.infer<typeof DecisionTarget>;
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
      case "company": return (await db.select({ o: companyStaff.userId }).from(companyStaff).where(and(eq(companyStaff.companyId, targetId), eq(companyStaff.role, "owner"))).orderBy(companyStaff.createdAt).limit(1))[0]?.o ?? null;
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
        await db.transaction(async (tx) => {
          const [r] = await tx.update(replies).set({ state: removed ? "removed" : "published" })
            .where(and(eq(replies.id, targetId), eq(replies.state, removed ? "published" : "removed"))).returning({ postId: replies.postId });
          if (!r) return;
          await tx.update(posts).set(removed
            ? { replyCount: sql`greatest(${posts.replyCount} - 1, 0)`, selectedReplyId: sql`nullif(${posts.selectedReplyId}, ${targetId}::uuid)` }
            : { replyCount: sql`${posts.replyCount} + 1` }).where(eq(posts.id, r.postId));
        });
        break;
      case "job":
        await db.update(jobs).set(removed ? { state: "removed", updatedAt: new Date() } : { state: "open", publishedAt: sql`coalesce(${jobs.publishedAt}, now())`, updatedAt: new Date() }).where(eq(jobs.id, targetId));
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

  /** What was decided about, as text, with the page it is on. */
  async function contentOf(kind: Target, targetId: string): Promise<{ text: string; url: string | null }> {
    const say = (parts: (string | null | undefined)[], url: string | null) => ({ text: parts.filter(Boolean).join("\n").slice(0, 1_000), url });
    switch (kind) {
      case "post": {
        const [p] = await db.select().from(posts).where(eq(posts.id, targetId));
        return say([p?.title, p?.body], `/posts/${targetId}`);
      }
      case "reply": {
        const [x] = await db.select().from(replies).where(eq(replies.id, targetId));
        return say([x?.body], x ? `/posts/${x.postId}` : null);
      }
      case "job": {
        const [j] = await db.select().from(jobs).where(eq(jobs.id, targetId));
        return say([j?.title, j?.description], `/jobs/${targetId}`);
      }
      case "profile": {
        const [p] = await db.select().from(profiles).where(eq(profiles.userId, targetId));
        return say([p?.displayName, p?.headline, p?.about], p ? `/in/${p.handle}` : null);
      }
      case "company": {
        const [c] = await db.select().from(companies).where(eq(companies.id, targetId));
        return say([c?.name, c?.about], c ? `/company/${c.slug}` : null);
      }
    }
  }

  /** Content in a community goes to that community's moderators too; the reporter does not choose. */
  async function scopeFor(kind: Target, targetId: string) {
    const inPost = kind === "post" ? eq(posts.id, targetId)
      : kind === "reply" ? inArray(posts.id, db.select({ id: replies.postId }).from(replies).where(eq(replies.id, targetId))) : null;
    if (!inPost) return "global";
    return (await db.select({ c: posts.communityId }).from(posts).where(inPost))[0]?.c ?? "global";
  }

  app.post("/v1/reports", {
    schema: {
      body: z.object({ targetKind: Target, targetId: z.uuid(), reason: z.enum(schema.reportReason.enumValues), details: z.string().trim().max(2_000).optional() }),
      response: { 202: z.null(), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    if (!(await ownerOf(req.body.targetKind, req.body.targetId))) return reply.code(404).send(notFound);
    await db.insert(reports).values({ reporterId: viewer, ...req.body, scope: await scopeFor(req.body.targetKind, req.body.targetId) }).onConflictDoNothing();
    return reply.code(202).send(null);
  });

  /** Open reports grouped by target, oldest first, limited to the scopes the viewer moderates. */
  app.get("/v1/moderation/queue", { schema: { response: { 200: ReportQueue, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const scopes = await scopesOf(viewer);
    if (!scopes.length) return reply.code(403).send(denied);
    const rows = await db.select().from(reports)
      .where(scopes.includes("global") ? eq(reports.state, "open") : and(eq(reports.state, "open"), inArray(reports.scope, scopes)))
      .orderBy(asc(reports.createdAt)).limit(1000);
    const grouped = new Map<string, Omit<ReportQueue["items"][number], "text" | "url">>();
    for (const r of rows) {
      const key = `${r.targetKind}:${r.targetId}`;
      const g = grouped.get(key) ?? { targetKind: r.targetKind, targetId: r.targetId, scope: r.scope, reports: 0, reasons: [], firstReportedAt: r.createdAt.toISOString() };
      g.reports++;
      if (!g.reasons.includes(r.reason)) g.reasons.push(r.reason);
      grouped.set(key, g);
    }
    const first = [...grouped.values()].slice(0, 50);
    return { items: await Promise.all(first.map(async (g) => ({ ...g, ...(await contentOf(g.targetKind, g.targetId)) }))) };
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
    schema: { response: { 200: AppealQueue, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    const scopes = await scopesOf(viewer);
    if (!viewer || !scopes.length) return reply.code(viewer ? 403 : 401).send(viewer ? denied : signIn);
    const rows = await db.select({ ap: appeals, a: moderationActions }).from(appeals).innerJoin(moderationActions, eq(moderationActions.id, appeals.actionId))
      .where(eq(appeals.state, "open")).orderBy(asc(appeals.createdAt)).limit(100);
    return {
      items: await Promise.all(rows.filter(({ a }) => canModerate(scopes, a.scope) && a.moderatorId !== viewer).map(async ({ ap, a }) => ({
        ...(await contentOf(a.targetKind, a.targetId)),
        id: ap.id, actionId: a.id, targetKind: a.targetKind, targetId: a.targetId, body: ap.body, originalReason: a.reason, createdAt: ap.createdAt.toISOString(),
      }))),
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

  /** Decisions about the member's own content, with where any appeal stands. */
  app.get("/v1/me/decisions", { schema: { response: { 200: MyDecisions, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const rows = await db.select({ a: moderationActions, appeal: appeals.state }).from(moderationActions).leftJoin(appeals, eq(appeals.actionId, moderationActions.id))
      .where(and(eq(moderationActions.ownerId, viewer), ne(moderationActions.action, "dismiss"))).orderBy(desc(moderationActions.createdAt)).limit(100);
    return {
      items: await Promise.all(rows.map(async ({ a, appeal }) => ({
        id: a.id, action: a.action, targetKind: a.targetKind, text: (await contentOf(a.targetKind, a.targetId)).text, reason: a.reason,
        createdAt: a.createdAt.toISOString(), canAppeal: a.action === "remove" && !appeal, appeal,
      }))),
    };
  });

  // ---- Work for global moderators that nobody reported ---------------------------------------
  const isGlobal = async (viewer: string) => (await scopesOf(viewer)).includes("global");

  app.get("/v1/moderation/reviews", { schema: { response: { 200: StaffReviews, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    if (!(await isGlobal(viewer))) return reply.code(403).send(denied);
    const [pending, waiting, ages] = await Promise.all([
      db.select({ id: companies.id, slug: companies.slug, name: companies.name, website: companies.website, domain: companies.verificationDomain })
        .from(companies).where(eq(companies.verification, "pending")).orderBy(companies.updatedAt).limit(100),
      db.select({ id: jobs.id, title: jobs.title, company: companies.name, description: jobs.description }).from(jobs)
        .innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.state, "in_review")).orderBy(jobs.createdAt).limit(100),
      db.select({ id: ageChecks.id, name: profiles.displayName, reasonCode: ageChecks.reasonCode, text: ageChecks.appealText }).from(ageChecks)
        .innerJoin(profiles, eq(profiles.userId, ageChecks.userId)).where(eq(ageChecks.state, "appealed")).orderBy(ageChecks.createdAt).limit(100),
    ]);
    return { companies: pending, jobs: waiting, ageAppeals: ages.map((a) => ({ ...a, text: a.text ?? "" })) };
  });

  /** Opens a job that waits for review, or answers a company's request to be verified. Nobody decides about their own company. */
  app.post("/v1/moderation/reviews", {
    schema: {
      body: z.object({ targetKind: z.enum(["job", "company"]), targetId: z.uuid(), approve: z.boolean(), reason: z.string().trim().min(3).max(1_000) }),
      response: { 201: z.object({ actionId: z.string() }), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    if (!(await isGlobal(viewer))) return reply.code(403).send(denied);
    const { targetKind, targetId, approve, reason } = req.body;
    const companyId = targetKind === "company" ? targetId : (await db.select({ c: jobs.companyId }).from(jobs).where(eq(jobs.id, targetId)))[0]?.c;
    if (!companyId) return reply.code(404).send(notFound);
    const [own] = await db.select({ r: companyStaff.role }).from(companyStaff).where(and(eq(companyStaff.companyId, companyId), eq(companyStaff.userId, viewer)));
    if (own) return reply.code(409).send({ error: "needs_different_moderator" });
    const ownerId = await ownerOf(targetKind, targetId);
    const actionId = await db.transaction(async (tx) => {
      const now = new Date();
      const [changed] = targetKind === "job"
        ? await tx.update(jobs).set(approve ? { state: "open", publishedAt: sql`coalesce(${jobs.publishedAt}, now())`, updatedAt: now } : { state: "removed", updatedAt: now })
          .where(and(eq(jobs.id, targetId), eq(jobs.state, "in_review"))).returning({ id: jobs.id })
        : await tx.update(companies).set({ verification: approve ? "verified" : "rejected", verifiedAt: approve ? now : null, updatedAt: now })
          .where(and(eq(companies.id, targetId), eq(companies.verification, "pending"))).returning({ id: companies.id });
      if (!changed) return null;
      const [a] = await tx.insert(moderationActions)
        // A refused job can be appealed like any other removal.
        .values({ moderatorId: viewer, action: approve ? "approve" : targetKind === "job" ? "remove" : "reject", targetKind, targetId, ownerId, reason, scope: "global" })
        .returning({ id: moderationActions.id });
      return a!.id;
    });
    if (!actionId) return reply.code(409).send({ error: "already_decided" });
    // A verified company's jobs carry its label in search, and an opened job appears there.
    await sync(db, search, targetKind, targetId);
    if (ownerId) await notify(db, { userId: ownerId, kind: "moderation", subjectId: actionId, dedupeKey: `moderation:${actionId}` });
    return reply.code(201).send({ actionId });
  });

  app.get("/v1/moderation/audit", {
    schema: { response: { 200: AuditLog, ...errors } },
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
