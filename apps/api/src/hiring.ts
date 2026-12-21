import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNull, schema, sql, type Db } from "@relay/db";
import { ApplicationNotes, ApplicationsQueue, MyApplications, ReviewerList, SAMPLE_MAX_BYTES, SAMPLE_TYPES, SampleLog, Stage, WorkSamples } from "@relay/contracts";
import { notify } from "@relay/notify";
import { sniff, type FileStore } from "./files.js";

const {
  applicationNotes, applicationStatus, companies, companyStaff, jobApplications, jobReviewers, jobs, profiles,
  workSampleAccessLog, workSampleShares, workSampleVersions, workSamples,
} = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const id = z.object({ id: z.uuid() });
const MANAGERS = ["owner", "admin", "recruiter"];

interface Opts { db: Db; files: FileStore; viewerId: (req: FastifyRequest) => Promise<string | null> }

export const hiringRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, files, viewerId }) => {
  app.addContentTypeParser([...SAMPLE_TYPES], { parseAs: "buffer", bodyLimit: SAMPLE_MAX_BYTES }, (_req, body, done) => done(null, body));

  /**
   * How the viewer may act on a job, read fresh on every request: "manager" (owner, admin or
   * recruiter of the hiring company), "reviewer" (assigned to this job), or null.
   */
  async function access(jobId: string, viewer: string | null) {
    if (!viewer) return null;
    const [row] = await db.select({ job: jobs, role: companyStaff.role, reviewer: jobReviewers.userId }).from(jobs)
      .leftJoin(companyStaff, and(eq(companyStaff.companyId, jobs.companyId), eq(companyStaff.userId, viewer)))
      .leftJoin(jobReviewers, and(eq(jobReviewers.jobId, jobs.id), eq(jobReviewers.userId, viewer)))
      .where(eq(jobs.id, jobId)).limit(1);
    if (!row) return null;
    if (!row.role) return { job: row.job, level: null, assigned: false };
    const assigned = Boolean(row.reviewer);
    const level = MANAGERS.includes(row.role) ? "manager" : assigned ? "reviewer" : null;
    return { job: row.job, level, assigned };
  }
  const signIn = { error: "sign_in_required" }, notFound = { error: "not_found" }, denied = { error: "not_allowed" };

  // ---- Reviewers ---------------------------------------------------------------------------
  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method, url: "/v1/jobs/:id/reviewers/:userId",
      schema: { params: z.object({ id: z.uuid(), userId: z.uuid() }), response: { 204: z.null(), ...errors } },
      async handler(req, reply) {
        const viewer = await viewerId(req);
        if (!viewer) return reply.code(401).send(signIn);
        const a = await access(req.params.id, viewer);
        if (!a) return reply.code(404).send(notFound);
        if (a.level !== "manager") return reply.code(403).send(denied);
        if (method === "DELETE") {
          await db.delete(jobReviewers).where(and(eq(jobReviewers.jobId, a.job.id), eq(jobReviewers.userId, req.params.userId)));
          return reply.code(204).send(null);
        }
        const [staff] = await db.select({ x: sql`1` }).from(companyStaff)
          .where(and(eq(companyStaff.companyId, a.job.companyId), eq(companyStaff.userId, req.params.userId))).limit(1);
        if (!staff) return reply.code(409).send({ error: "not_company_staff" });
        await db.insert(jobReviewers).values({ jobId: a.job.id, userId: req.params.userId }).onConflictDoNothing();
        return reply.code(204).send(null);
      },
    });
  }

  app.get("/v1/jobs/:id/reviewers", { schema: { params: id, response: { 200: ReviewerList, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const a = await access(req.params.id, viewer);
    if (!a) return reply.code(404).send(notFound);
    if (a.level !== "manager") return reply.code(403).send(denied);
    const items = await db.select({
      userId: profiles.userId, name: profiles.displayName, role: companyStaff.role, isReviewer: sql<boolean>`${jobReviewers.userId} is not null`,
    }).from(companyStaff).innerJoin(profiles, eq(profiles.userId, companyStaff.userId))
      .leftJoin(jobReviewers, and(eq(jobReviewers.jobId, a.job.id), eq(jobReviewers.userId, companyStaff.userId)))
      .where(eq(companyStaff.companyId, a.job.companyId)).orderBy(profiles.displayName);
    return { items };
  });

  // ---- Applicant queue ---------------------------------------------------------------------
  app.get("/v1/jobs/:id/applications", {
    schema: {
      params: id,
      response: { 200: ApplicationsQueue, ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const a = await access(req.params.id, viewer);
    if (!a) return reply.code(404).send(notFound);
    if (!a.level) return reply.code(403).send(denied);
    const rows = await db.select({ ap: jobApplications, p: profiles, st: applicationStatus }).from(jobApplications)
      .innerJoin(profiles, eq(profiles.userId, jobApplications.userId))
      .leftJoin(applicationStatus, eq(applicationStatus.applicationId, jobApplications.id))
      .where(eq(jobApplications.jobId, a.job.id)).orderBy(asc(jobApplications.createdAt)).limit(500);
    const shares = a.assigned
      ? await db.select({ shareId: workSampleShares.id, title: workSamples.title, version: workSampleVersions.version, by: workSampleShares.sharedBy }).from(workSampleShares)
        .innerJoin(workSampleVersions, eq(workSampleVersions.id, workSampleShares.versionId)).innerJoin(workSamples, eq(workSamples.id, workSampleVersions.sampleId))
        .where(and(eq(workSampleShares.jobId, a.job.id), isNull(workSampleShares.revokedAt), gt(workSampleShares.expiresAt, new Date())))
      : [];
    return {
      job: { id: a.job.id, title: a.job.title }, canManage: a.level === "manager",
      items: rows.map(({ ap, p, st }) => ({
        samples: shares.filter((s) => s.by === ap.userId).map(({ shareId, title, version }) => ({ shareId, title, version })),
        id: ap.id, candidate: { userId: p.userId, handle: p.handle, name: p.displayName }, note: ap.note,
        stage: st?.stage ?? "applied", releasedStage: st?.releasedStage ?? "applied", appliedAt: ap.createdAt.toISOString(),
      })),
    };
  });

  async function applicationFor(appId: string, viewer: string | null) {
    const [ap] = await db.select().from(jobApplications).where(eq(jobApplications.id, appId)).limit(1);
    if (!ap) return null;
    const a = await access(ap.jobId, viewer);
    return a?.level ? { ap, level: a.level } : null;
  }

  /** Managers move the internal stage; `release` shows the current stage to the candidate. */
  app.patch("/v1/applications/:id", {
    schema: { params: id, body: z.object({ stage: Stage.optional(), release: z.boolean().optional() }), response: { 200: z.object({ stage: Stage, releasedStage: Stage }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const found = await applicationFor(req.params.id, viewer);
    if (!found) return reply.code(404).send(notFound);
    if (found.level !== "manager") return reply.code(403).send(denied);
    const [cur] = await db.select().from(applicationStatus).where(eq(applicationStatus.applicationId, found.ap.id)).limit(1);
    const stage = req.body.stage ?? cur?.stage ?? "applied";
    const releasedStage = req.body.release ? stage : cur?.releasedStage ?? "applied";
    await db.insert(applicationStatus).values({ applicationId: found.ap.id, stage, releasedStage })
      .onConflictDoUpdate({ target: applicationStatus.applicationId, set: { stage, releasedStage, updatedAt: new Date() } });
    if (req.body.release && releasedStage !== (cur?.releasedStage ?? "applied")) {
      await notify(db, { userId: found.ap.userId, kind: "application_update", subjectId: found.ap.id, dedupeKey: `application:${found.ap.id}:${releasedStage}` });
    }
    return { stage, releasedStage };
  });

  app.post("/v1/applications/:id/notes", {
    schema: { params: id, body: z.object({ body: z.string().trim().min(1).max(5_000) }), response: { 201: z.object({ id: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const found = await applicationFor(req.params.id, viewer);
    if (!found) return reply.code(404).send(notFound);
    const [n] = await db.insert(applicationNotes).values({ applicationId: found.ap.id, authorId: viewer, body: req.body.body }).returning({ id: applicationNotes.id });
    return reply.code(201).send(n!);
  });

  app.get("/v1/applications/:id/notes", {
    schema: { params: id, response: { 200: ApplicationNotes, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const found = await applicationFor(req.params.id, viewer);
    if (!found) return reply.code(404).send(notFound);
    const rows = await db.select({ n: applicationNotes, author: profiles.displayName }).from(applicationNotes).innerJoin(profiles, eq(profiles.userId, applicationNotes.authorId))
      .where(eq(applicationNotes.applicationId, found.ap.id)).orderBy(asc(applicationNotes.createdAt));
    return { items: rows.map(({ n, author }) => ({ id: n.id, authorId: n.authorId, author, body: n.body, createdAt: n.createdAt.toISOString() })) };
  });

  /** The candidate's view: only released stages, never notes or internal stages. */
  app.get("/v1/me/applications", {
    schema: { response: { 200: MyApplications, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const rows = await db.select({ ap: jobApplications, j: jobs, c: companies, released: applicationStatus.releasedStage }).from(jobApplications)
      .innerJoin(jobs, eq(jobs.id, jobApplications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
      .leftJoin(applicationStatus, eq(applicationStatus.applicationId, jobApplications.id))
      .where(eq(jobApplications.userId, viewer)).orderBy(desc(jobApplications.createdAt)).limit(200);
    return { items: rows.map(({ ap, j, c, released }) => ({ id: ap.id, job: { id: j.id, title: j.title, company: c.name }, stage: released ?? "applied", appliedAt: ap.createdAt.toISOString() })) };
  });

  // ---- Work samples ------------------------------------------------------------------------
  app.post("/v1/work-samples", {
    schema: { body: z.object({ title: z.string().trim().min(1).max(150) }), response: { 201: z.object({ id: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [s] = await db.insert(workSamples).values({ ownerId: viewer, title: req.body.title }).returning({ id: workSamples.id });
    return reply.code(201).send(s!);
  });

  const ownSample = async (sampleId: string, viewer: string) =>
    (await db.select().from(workSamples).where(and(eq(workSamples.id, sampleId), eq(workSamples.ownerId, viewer))).limit(1))[0];

  app.get("/v1/work-samples", { schema: { response: { 200: WorkSamples, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const rows = await db.select({ s: workSamples, v: workSampleVersions }).from(workSamples)
      .leftJoin(workSampleVersions, eq(workSampleVersions.sampleId, workSamples.id))
      .where(eq(workSamples.ownerId, viewer)).orderBy(desc(workSamples.createdAt), desc(workSampleVersions.version));
    const items = new Map<string, z.infer<typeof WorkSamples>["items"][number]>();
    for (const { s, v } of rows) {
      const item = items.get(s.id) ?? { id: s.id, title: s.title, versions: [] };
      if (v) item.versions.push({ id: v.id, version: v.version, description: v.description, mime: v.mime, bytes: v.bytes, createdAt: v.createdAt.toISOString() });
      items.set(s.id, item);
    }
    return { items: [...items.values()] };
  });

  /** The request body is the file itself. The server names the stored file, so nobody can point a version at someone else's. */
  app.post("/v1/work-samples/:id/versions", {
    bodyLimit: SAMPLE_MAX_BYTES,
    schema: {
      params: id, querystring: z.object({ description: z.string().trim().max(2_000).optional() }),
      response: { 201: z.object({ id: z.string(), version: z.number() }), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const s = await ownSample(req.params.id, viewer);
    if (!s) return reply.code(404).send(notFound);
    const body = req.body;
    const mime = Buffer.isBuffer(body) ? sniff(body) : null;
    if (!Buffer.isBuffer(body) || !mime) return reply.code(400).send({ error: "file_type" });
    const file = { description: req.query.description || null, fileKey: `samples/${viewer}/${randomUUID()}`, mime, bytes: body.length };
    await files.put(file.fileKey, body, mime);
    const v = await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from ${workSamples} where ${workSamples.id} = ${s.id} for update`);
      const [last] = await tx.select({ n: sql<number>`coalesce(max(${workSampleVersions.version}), 0)::int` }).from(workSampleVersions).where(eq(workSampleVersions.sampleId, s.id));
      const [row] = await tx.insert(workSampleVersions).values({ sampleId: s.id, version: (last?.n ?? 0) + 1, ...file }).returning();
      return row!;
    });
    return reply.code(201).send({ id: v.id, version: v.version });
  });

  /** Share one version with one job you applied to. Only that job's reviewers can open it. */
  app.post("/v1/work-samples/versions/:id/shares", {
    schema: { params: id, body: z.object({ jobId: z.uuid(), days: z.number().int().min(1).max(90).default(30) }), response: { 201: z.object({ id: z.string(), expiresAt: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [v] = await db.select({ v: workSampleVersions }).from(workSampleVersions).innerJoin(workSamples, eq(workSamples.id, workSampleVersions.sampleId))
      .where(and(eq(workSampleVersions.id, req.params.id), eq(workSamples.ownerId, viewer))).limit(1);
    if (!v) return reply.code(404).send(notFound);
    const [applied] = await db.select({ x: sql`1` }).from(jobApplications).where(and(eq(jobApplications.jobId, req.body.jobId), eq(jobApplications.userId, viewer))).limit(1);
    if (!applied) return reply.code(409).send({ error: "apply_first" });
    const expiresAt = new Date(Date.now() + req.body.days * 86_400_000);
    const [share] = await db.insert(workSampleShares).values({ versionId: v.v.id, jobId: req.body.jobId, sharedBy: viewer, expiresAt }).returning();
    return reply.code(201).send({ id: share!.id, expiresAt: share!.expiresAt.toISOString() });
  });

  app.delete("/v1/work-samples/shares/:id", { schema: { params: id, response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [s] = await db.update(workSampleShares).set({ revokedAt: new Date() })
      .where(and(eq(workSampleShares.id, req.params.id), eq(workSampleShares.sharedBy, viewer))).returning({ id: workSampleShares.id });
    return s ? reply.code(204).send(null) : reply.code(404).send(notFound);
  });

  /** Always a download with a fixed name, so an uploaded file can never run as a page of this site. */
  const sendFile = async (reply: FastifyReply, v: { fileKey: string; mime: string; version: number }) =>
    reply.header("content-type", v.mime).header("x-content-type-options", "nosniff").header("cache-control", "private, no-store")
      .header("content-disposition", `attachment; filename="work-sample-v${v.version}.${v.mime.split("/")[1]}"`)
      .send(await files.get(v.fileKey));

  app.get("/v1/work-samples/versions/:id/file", { schema: { params: id } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [row] = await db.select({ v: workSampleVersions }).from(workSampleVersions).innerJoin(workSamples, eq(workSamples.id, workSampleVersions.sampleId))
      .where(and(eq(workSampleVersions.id, req.params.id), eq(workSamples.ownerId, viewer))).limit(1);
    return row ? sendFile(reply, row.v) : reply.code(404).send(notFound);
  });

  /**
   * A reviewer opens a shared sample. Allowed only while the share is live and the viewer is an
   * assigned reviewer of that exact job; every open is logged for the owner.
   */
  app.get("/v1/shared-samples/:id/file", { schema: { params: id } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const [row] = await db.select({ sh: workSampleShares, v: workSampleVersions }).from(workSampleShares)
      .innerJoin(workSampleVersions, eq(workSampleVersions.id, workSampleShares.versionId))
      .where(eq(workSampleShares.id, req.params.id)).limit(1);
    if (!row || row.sh.revokedAt || row.sh.expiresAt <= new Date()) return reply.code(404).send(notFound);
    const a = await access(row.sh.jobId, viewer);
    // Assigned reviewers of this exact job only: not other recruiters, vacancies or employers.
    if (!a?.assigned) return reply.code(404).send(notFound);
    await db.insert(workSampleAccessLog).values({ shareId: row.sh.id, viewerId: viewer });
    return sendFile(reply, row.v);
  });

  /** The owner's sharing log: every share of every version, and who opened it when. */
  app.get("/v1/work-samples/:id/log", {
    schema: {
      params: id,
      response: { 200: SampleLog, ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send(signIn);
    const s = await ownSample(req.params.id, viewer);
    if (!s) return reply.code(404).send(notFound);
    const shares = await db.select({ sh: workSampleShares, v: workSampleVersions.version, job: jobs.title }).from(workSampleShares)
      .innerJoin(workSampleVersions, eq(workSampleVersions.id, workSampleShares.versionId))
      .innerJoin(jobs, eq(jobs.id, workSampleShares.jobId))
      .where(eq(workSampleVersions.sampleId, s.id)).orderBy(desc(workSampleShares.createdAt));
    const ids = shares.map((x) => x.sh.id);
    const opens = ids.length
      ? await db.select({ shareId: workSampleAccessLog.shareId, name: profiles.displayName, at: workSampleAccessLog.createdAt }).from(workSampleAccessLog)
        .leftJoin(profiles, eq(profiles.userId, workSampleAccessLog.viewerId)).where(inArray(workSampleAccessLog.shareId, ids)).orderBy(asc(workSampleAccessLog.createdAt))
      : [];
    const now = new Date();
    return {
      shares: shares.map(({ sh, v, job }) => ({
        id: sh.id, version: v, job, expiresAt: sh.expiresAt.toISOString(),
        state: sh.revokedAt ? "revoked" as const : sh.expiresAt <= now ? "expired" as const : "live" as const,
        opens: opens.filter((o) => o.shareId === sh.id).map((o) => ({ by: o.name ?? "Former member", at: o.at.toISOString() })),
      })),
    };
  });
};
