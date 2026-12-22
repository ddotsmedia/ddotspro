import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  AddStaffBody, ApplyBody, CompanyView, CreateCompanyBody, CreateJobBody, JobsPage, JobsQuery, JobView, ReportBody, StaffList, VerificationBody,
} from "@relay/contracts";
import { decodeCursor, encodeCursor } from "@relay/domain";
import { and, desc, eq, lt, or, schema, sql, type Db, type SQL } from "@relay/db";
import { sync, type Kind, type SearchIndex } from "@relay/search";
import { findByHandle } from "./members.js";

const { companies, companyStaff, jobs, jobApplications, jobReports, profiles } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
/** Distinct member reports that pull an open job back into review. */
export const REPORTS_TO_HIDE = 3;

type Role = "owner" | "admin" | "recruiter" | "editor";
const CAN_MANAGE: Role[] = ["owner", "admin"];
const CAN_POST: Role[] = ["owner", "admin", "recruiter"];

interface Opts { db: Db; search: SearchIndex; viewerId: (req: FastifyRequest) => Promise<string | null> }

export const workRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, search, viewerId }) => {
  /** Keeps the search index in step after a write; a failure is logged and repaired by the worker's reindex. */
  const reindex = (kind: Kind, id: string) => sync(db, search, kind, id).catch((err: unknown) => app.log.warn({ err, kind, id }, "search sync failed"));

  const bySlug = async (slug: string) =>
    (await db.select().from(companies).where(eq(sql`lower(${companies.slug})`, slug.toLowerCase())).limit(1))[0];

  /** Read fresh on every request, so a removed staff member loses access immediately. */
  const roleIn = async (companyId: string, userId: string | null): Promise<Role | null> => {
    if (!userId) return null;
    const [row] = await db.select({ role: companyStaff.role }).from(companyStaff)
      .where(and(eq(companyStaff.companyId, companyId), eq(companyStaff.userId, userId))).limit(1);
    return row?.role ?? null;
  };

  const jobView = (j: typeof jobs.$inferSelect, c: typeof companies.$inferSelect) => ({
    id: j.id,
    company: { slug: c.slug, name: c.name, verified: c.verification === "verified" },
    title: j.title, description: j.description, location: j.location, workMode: j.workMode,
    pay: { min: j.payMin, max: j.payMax, currency: j.payCurrency, period: j.payPeriod },
    state: j.state,
    publishedAt: j.publishedAt?.toISOString() ?? null,
  });

  app.post("/v1/companies", { schema: { body: CreateCompanyBody, response: { 201: CompanyView, ...errors } } }, async (req, reply) => {
    const actor = await viewerId(req);
    if (!actor) return reply.code(401).send({ error: "sign_in_required" });
    if (await bySlug(req.body.slug)) return reply.code(409).send({ error: "slug_taken" });
    const c = await db.transaction(async (tx) => {
      const [row] = await tx.insert(companies).values(req.body).returning();
      await tx.insert(companyStaff).values({ companyId: row!.id, userId: actor, role: "owner" });
      return row!;
    });
    await reindex("company", c.id);
    return reply.code(201).send({ ...c, verified: false, openJobs: 0, website: c.website, industry: c.industry, location: c.location, about: c.about });
  });

  app.get("/v1/companies/:slug", { schema: { params: z.object({ slug: z.string() }), response: { 200: CompanyView, ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c) return reply.code(404).send({ error: "not_found" });
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(jobs).where(and(eq(jobs.companyId, c.id), eq(jobs.state, "open")));
    return {
      id: c.id, slug: c.slug, name: c.name, website: c.website, industry: c.industry, location: c.location, about: c.about,
      verified: c.verification === "verified", openJobs: n?.n ?? 0,
    };
  });

  const ownersOf = async (companyId: string) =>
    (await db.select({ id: companyStaff.userId }).from(companyStaff).where(and(eq(companyStaff.companyId, companyId), eq(companyStaff.role, "owner")))).length;

  app.get("/v1/companies/:slug/staff", { schema: { params: z.object({ slug: z.string() }), response: { 200: StaffList, ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c || !(await roleIn(c.id, await viewerId(req)))) return reply.code(404).send({ error: "not_found" });
    const items = await db.select({ userId: profiles.userId, handle: profiles.handle, name: profiles.displayName, role: companyStaff.role }).from(companyStaff)
      .innerJoin(profiles, eq(profiles.userId, companyStaff.userId)).where(eq(companyStaff.companyId, c.id)).orderBy(profiles.displayName);
    return { items };
  });

  app.post("/v1/companies/:slug/staff", { schema: { params: z.object({ slug: z.string() }), body: AddStaffBody, response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c) return reply.code(404).send({ error: "not_found" });
    const role = await roleIn(c.id, await viewerId(req));
    if (!role || !CAN_MANAGE.includes(role)) return reply.code(403).send({ error: "not_allowed" });
    const { body } = req;
    if (body.role === "owner" && role !== "owner") return reply.code(403).send({ error: "not_allowed" });
    const userId = "userId" in body ? body.userId : (await findByHandle(db, body.handle))?.userId;
    if (!userId) return reply.code(404).send({ error: "no_such_person" });
    // The last owner cannot be given a smaller role, by themselves or anyone else.
    const now = await roleIn(c.id, userId);
    if (now === "owner" && body.role !== "owner" && (role !== "owner" || (await ownersOf(c.id)) <= 1)) return reply.code(409).send({ error: "last_owner" });
    await db.insert(companyStaff).values({ companyId: c.id, userId, role: body.role })
      .onConflictDoUpdate({ target: [companyStaff.companyId, companyStaff.userId], set: { role: body.role } });
    return reply.code(204).send(null);
  });

  app.delete("/v1/companies/:slug/staff/:userId", { schema: { params: z.object({ slug: z.string(), userId: z.uuid() }), response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c) return reply.code(404).send({ error: "not_found" });
    const role = await roleIn(c.id, await viewerId(req));
    if (!role || !CAN_MANAGE.includes(role)) return reply.code(403).send({ error: "not_allowed" });
    const target = await roleIn(c.id, req.params.userId);
    if (target === "owner") {
      if (role !== "owner" || (await ownersOf(c.id)) <= 1) return reply.code(409).send({ error: "last_owner" });
    }
    await db.delete(companyStaff).where(and(eq(companyStaff.companyId, c.id), eq(companyStaff.userId, req.params.userId)));
    return reply.code(204).send(null);
  });

  app.post("/v1/companies/:slug/verification", { schema: { params: z.object({ slug: z.string() }), body: VerificationBody, response: { 202: z.object({ state: z.string() }), ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c) return reply.code(404).send({ error: "not_found" });
    const role = await roleIn(c.id, await viewerId(req));
    if (!role || !CAN_MANAGE.includes(role)) return reply.code(403).send({ error: "not_allowed" });
    if (c.verification === "verified") return reply.code(409).send({ error: "already_verified" });
    await db.update(companies).set({ verification: "pending", verificationDomain: req.body.domain.toLowerCase(), updatedAt: new Date() }).where(eq(companies.id, c.id));
    return reply.code(202).send({ state: "pending" });
  });

  app.post("/v1/companies/:slug/jobs", { schema: { params: z.object({ slug: z.string() }), body: CreateJobBody, response: { 201: JobView, ...errors } } }, async (req, reply) => {
    const c = await bySlug(req.params.slug);
    if (!c) return reply.code(404).send({ error: "not_found" });
    const actor = await viewerId(req);
    const role = await roleIn(c.id, actor);
    if (!actor || !role || !CAN_POST.includes(role)) return reply.code(403).send({ error: "not_allowed" });
    // A company's first listing is reviewed by a person unless the employer is verified.
    const [prior] = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.companyId, c.id), sql`${jobs.publishedAt} is not null`)).limit(1);
    const open = c.verification === "verified" || Boolean(prior);
    const [j] = await db.insert(jobs).values({
      ...req.body, companyId: c.id, postedBy: actor, state: open ? "open" : "in_review", publishedAt: open ? new Date() : null,
    }).returning();
    await reindex("job", j!.id);
    return reply.code(201).send(jobView(j!, c));
  });

  app.get("/v1/jobs", { schema: { querystring: JobsQuery, response: { 200: JobsPage, ...errors } } }, async (req, reply) => {
    let cursor;
    try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
    const { q, location, mode } = req.query;
    /** Typed text is matched as it is, so % and _ are not wildcards. */
    const has = (column: SQL | typeof jobs.title, words: string) => sql`${column} ilike ${`%${words.replace(/[\\%_]/g, "\\$&")}%`}`;
    const conds: SQL[] = [eq(jobs.state, "open")];
    for (const word of q?.split(/\s+/).filter(Boolean) ?? []) {
      conds.push(has(sql`concat_ws(' ', ${jobs.title}, ${companies.name}, ${jobs.description})`, word));
    }
    if (location) conds.push(has(sql`${jobs.location}`, location));
    if (mode) conds.push(eq(jobs.workMode, mode));
    if (cursor) {
      const at = new Date(cursor.createdAt);
      conds.push(or(lt(jobs.publishedAt, at), and(eq(jobs.publishedAt, at), lt(jobs.id, cursor.id)))!);
    }
    const rows = await db.select({ j: jobs, c: companies }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(and(...conds)).orderBy(desc(jobs.publishedAt), desc(jobs.id)).limit(req.query.limit + 1);
    const page = rows.slice(0, req.query.limit);
    const last = page.at(-1);
    return {
      items: page.map(({ j, c }) => jobView(j, c)),
      nextCursor: rows.length > req.query.limit && last ? encodeCursor({ createdAt: last.j.publishedAt!.toISOString(), id: last.j.id }) : null,
    };
  });

  /** Open and closed jobs are public; jobs in review or removed are visible only to company staff. */
  const visibleJob = async (id: string, viewer: string | null) => {
    const [row] = await db.select({ j: jobs, c: companies }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, id)).limit(1);
    if (!row) return null;
    if (row.j.state === "open" || row.j.state === "closed" || (await roleIn(row.c.id, viewer))) return row;
    return null;
  };

  app.get("/v1/jobs/:id", { schema: { params: z.object({ id: z.uuid() }), response: { 200: JobView, ...errors } } }, async (req, reply) => {
    const row = await visibleJob(req.params.id, await viewerId(req));
    return row ? jobView(row.j, row.c) : reply.code(404).send({ error: "not_found" });
  });

  app.post("/v1/jobs/:id/close", { schema: { params: z.object({ id: z.uuid() }), response: { 200: JobView, ...errors } } }, async (req, reply) => {
    const actor = await viewerId(req);
    const row = await visibleJob(req.params.id, actor);
    if (!row) return reply.code(404).send({ error: "not_found" });
    const role = await roleIn(row.c.id, actor);
    if (!role || !CAN_POST.includes(role)) return reply.code(403).send({ error: "not_allowed" });
    const [j] = await db.update(jobs).set({ state: "closed", closedAt: new Date(), updatedAt: new Date() }).where(eq(jobs.id, row.j.id)).returning();
    await reindex("job", j!.id);
    return jobView(j!, row.c);
  });

  app.post("/v1/jobs/:id/applications", { schema: { params: z.object({ id: z.uuid() }), body: ApplyBody, response: { 201: z.object({ id: z.string() }), ...errors } } }, async (req, reply) => {
    const actor = await viewerId(req);
    if (!actor) return reply.code(401).send({ error: "sign_in_required" });
    // The state check and the insert are one statement, so a job closed a moment ago refuses the application.
    const res = await db.execute(sql`
      insert into ${jobApplications} (job_id, user_id, note)
      select ${jobs.id}, ${actor}, ${req.body.note ?? null} from ${jobs} where ${jobs.id} = ${req.params.id} and ${jobs.state} = 'open'
      on conflict (job_id, user_id) do nothing
      returning id`);
    const id = (res.rows[0] as { id?: string } | undefined)?.id;
    if (id) return reply.code(201).send({ id });
    const row = await visibleJob(req.params.id, actor);
    if (!row) return reply.code(404).send({ error: "not_found" });
    return reply.code(409).send({ error: row.j.state === "open" ? "already_applied" : "job_not_open" });
  });

  app.post("/v1/jobs/:id/reports", { schema: { params: z.object({ id: z.uuid() }), body: ReportBody, response: { 202: z.null(), ...errors } } }, async (req, reply) => {
    const actor = await viewerId(req);
    if (!actor) return reply.code(401).send({ error: "sign_in_required" });
    const row = await visibleJob(req.params.id, actor);
    if (!row) return reply.code(404).send({ error: "not_found" });
    await db.insert(jobReports).values({ jobId: row.j.id, reporterId: actor, reason: req.body.reason }).onConflictDoNothing();
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(jobReports).where(eq(jobReports.jobId, row.j.id));
    if ((n?.n ?? 0) >= REPORTS_TO_HIDE && row.j.state === "open") {
      await db.update(jobs).set({ state: "in_review", updatedAt: new Date() }).where(and(eq(jobs.id, row.j.id), eq(jobs.state, "open")));
      await reindex("job", row.j.id);
    }
    return reply.code(202).send(null);
  });

  const KINDS = ["person", "post", "company", "job"] as const;
  app.get("/v1/search", {
    schema: {
      querystring: z.object({ q: z.string().trim().min(2).max(100), type: z.enum(KINDS).optional(), limit: z.coerce.number().int().min(1).max(30).default(10) }),
      response: { 200: z.object({ items: z.array(z.object({ id: z.string(), kind: z.enum(KINDS), title: z.string(), text: z.string(), url: z.string() })) }), ...errors },
    },
  }, async (req) => {
    const viewer = await viewerId(req);
    const kinds = req.query.type ? [req.query.type] : [...KINDS];
    const found = await search.query(req.query.q, kinds, req.query.limit * 2);
    let hidden = new Set<string>();
    if (viewer) {
      const rows = await db.select({ a: schema.blocks.blockerId, b: schema.blocks.blockedId }).from(schema.blocks)
        .where(or(eq(schema.blocks.blockerId, viewer), eq(schema.blocks.blockedId, viewer)));
      hidden = new Set(rows.map((r) => (r.a === viewer ? r.b : r.a)));
    }
    const items = found.filter((d) => !d.ownerId || !hidden.has(d.ownerId)).slice(0, req.query.limit)
      .map(({ id, kind, title, text, url }) => ({ id, kind, title, text: text.slice(0, 280), url }));
    return { items };
  });
};
