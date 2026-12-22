import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { AddSkillBody, CreateEventBody, EventsQuery, EventView, ExperienceBody, ExperienceView, SavedItem, SaveKind, SkillView } from "@relay/contracts";
import { and, asc, desc, eq, gte, inArray, or, schema, sql, type Db, type SQL } from "@relay/db";
import { canSee } from "@relay/domain";
import { findByHandle, isDuplicate, ownProfile, relationship } from "./members.js";
import { readablePost } from "./posts.js";

const { blocks, companies, endorsements, eventAttendees, events, experiences, jobs, posts, profiles, saves, skills, users } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const signInFirst = { error: "sign_in_required" };
const notFound = { error: "not_found" };
const Done = z.object({ ok: z.literal(true) });
const done = { ok: true as const };
const MAX_SKILLS = 50;

const MAX_EXPERIENCES = 50;

interface Opts {
  db: Db;
  viewerId: (req: FastifyRequest) => Promise<string | null>;
  /** Skills and public experience are part of how a person is found. */
  reindexPerson: (userId: string) => Promise<void>;
}

/** Neither side blocked the other, and the member is not suspended. */
const visibleMember = (viewer: string | null, column: SQL | typeof events.hostId) => sql`exists (select 1 from ${users} where ${users.id} = ${column} and ${users.state} <> 'suspended')
  ${viewer ? sql`and not exists (select 1 from ${blocks} where (${blocks.blockerId} = ${viewer} and ${blocks.blockedId} = ${column})
    or (${blocks.blockedId} = ${viewer} and ${blocks.blockerId} = ${column}))` : sql``}`;

/** Skills and endorsements, experience, events with RSVPs, and saved items. */
export const careerRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, viewerId, reindexPerson }) => {
  // Skills

  const handleParams = z.object({ handle: z.string().min(1).max(40) });
  const idParams = z.object({ id: z.uuid() });

  app.get("/v1/profiles/:handle/skills", { schema: { params: handleParams, response: { 200: z.array(SkillView), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    const p = await findByHandle(db, req.params.handle);
    if (!p || (await relationship(db, viewer, p.userId)).isBlocked) return reply.code(404).send(notFound);
    return db.select({
      id: skills.id, name: skills.name,
      endorsements: sql<number>`count(${endorsements.endorserId})::int`,
      endorsedByMe: sql<boolean>`coalesce(bool_or(${endorsements.endorserId} = ${viewer}::uuid), false)`,
    }).from(skills).leftJoin(endorsements, eq(endorsements.skillId, skills.id)).where(eq(skills.userId, p.userId))
      .groupBy(skills.id).orderBy(desc(sql`count(${endorsements.endorserId})`), asc(skills.createdAt));
  });

  app.post("/v1/me/skills", { schema: { body: AddSkillBody, response: { 201: z.object({ id: z.uuid() }), ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    await ownProfile(db, userId);
    const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(skills).where(eq(skills.userId, userId));
    if ((count?.n ?? 0) >= MAX_SKILLS) return reply.code(409).send({ error: "too_many_skills" });
    try {
      const [row] = await db.insert(skills).values({ userId, name: req.body.name }).returning({ id: skills.id });
      await reindexPerson(userId);
      return reply.code(201).send(row!);
    } catch (e) {
      if (isDuplicate(e)) return reply.code(409).send({ error: "skill_exists" });
      throw e;
    }
  });

  app.delete("/v1/me/skills/:id", { schema: { params: idParams, response: { 200: Done, ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    const gone = await db.delete(skills).where(and(eq(skills.id, req.params.id), eq(skills.userId, userId))).returning({ id: skills.id });
    if (gone.length) await reindexPerson(userId);
    return gone.length ? done : reply.code(404).send(notFound);
  });

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/skills/:id/endorsement",
      schema: { params: idParams, response: { 200: Done, ...errors } },
      async handler(req, reply) {
        const userId = await viewerId(req);
        if (!userId) return reply.code(401).send(signInFirst);
        if (method === "DELETE") {
          await db.delete(endorsements).where(and(eq(endorsements.skillId, req.params.id), eq(endorsements.endorserId, userId)));
          return done;
        }
        const [skill] = await db.select({ owner: skills.userId }).from(skills).where(eq(skills.id, req.params.id));
        if (!skill) return reply.code(404).send(notFound);
        if (skill.owner === userId) return reply.code(403).send({ error: "cannot_endorse_self" });
        const rel = await relationship(db, userId, skill.owner);
        if (rel.isBlocked) return reply.code(404).send(notFound);
        if (!rel.isConnected) return reply.code(403).send({ error: "connections_only" });
        await db.insert(endorsements).values({ skillId: req.params.id, endorserId: userId }).onConflictDoNothing();
        return done;
      },
    });
  }

  // Experience

  app.get("/v1/profiles/:handle/experience", {
    schema: { params: handleParams, querystring: z.object({ as: z.literal("guest").optional() }), response: { 200: z.array(ExperienceView), ...errors } },
  }, async (req, reply) => {
    const viewer = req.query.as === "guest" ? null : await viewerId(req);
    const p = await findByHandle(db, req.params.handle);
    if (!p) return reply.code(404).send(notFound);
    const rel = await relationship(db, viewer, p.userId);
    if (rel.isBlocked) return reply.code(404).send(notFound);
    const rows = await db.select().from(experiences).where(eq(experiences.userId, p.userId))
      .orderBy(sql`${experiences.endMonth} desc nulls first`, desc(experiences.startMonth), asc(experiences.createdAt));
    return rows.filter((e) => canSee(e.audience, p.userId, { userId: viewer, isRecruiter: rel.isRecruiter }, rel))
      .map(({ id, kind, title, organization, startMonth, endMonth, description, audience }) =>
        ({ id, kind, title, organization, startMonth, endMonth, description, audience: viewer === p.userId ? audience : null }));
  });

  const backwards = (b: ExperienceBody) => b.endMonth !== undefined && b.endMonth < b.startMonth;

  app.post("/v1/me/experience", { schema: { body: ExperienceBody, response: { 201: z.object({ id: z.uuid() }), ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    if (backwards(req.body)) return reply.code(400).send({ error: "ends_before_start" });
    await ownProfile(db, userId);
    const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(experiences).where(eq(experiences.userId, userId));
    if ((count?.n ?? 0) >= MAX_EXPERIENCES) return reply.code(409).send({ error: "too_many_experiences" });
    const [row] = await db.insert(experiences).values({ ...req.body, userId }).returning({ id: experiences.id });
    await reindexPerson(userId);
    return reply.code(201).send(row!);
  });

  /** Replaces the whole entry, so a field left out becomes empty. */
  app.put("/v1/me/experience/:id", { schema: { params: idParams, body: ExperienceBody, response: { 200: Done, ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    if (backwards(req.body)) return reply.code(400).send({ error: "ends_before_start" });
    const { endMonth = null, description = null, ...rest } = req.body;
    const hit = await db.update(experiences).set({ ...rest, endMonth, description })
      .where(and(eq(experiences.id, req.params.id), eq(experiences.userId, userId))).returning({ id: experiences.id });
    if (hit.length) await reindexPerson(userId);
    return hit.length ? done : reply.code(404).send(notFound);
  });

  app.delete("/v1/me/experience/:id", { schema: { params: idParams, response: { 200: Done, ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    const gone = await db.delete(experiences).where(and(eq(experiences.id, req.params.id), eq(experiences.userId, userId))).returning({ id: experiences.id });
    if (gone.length) await reindexPerson(userId);
    return gone.length ? done : reply.code(404).send(notFound);
  });

  // Events

  const readEvents = (viewer: string | null, where: SQL | undefined) =>
    db.select({
      e: events, hostName: profiles.displayName, hostHandle: profiles.handle,
      going: sql<number>`(select count(*)::int from ${eventAttendees} where ${eventAttendees.eventId} = ${events.id})`,
      isGoing: viewer
        ? sql<boolean>`exists (select 1 from ${eventAttendees} where ${eventAttendees.eventId} = ${events.id} and ${eventAttendees.userId} = ${viewer})`
        : sql<boolean>`false`,
    }).from(events).innerJoin(profiles, eq(profiles.userId, events.hostId))
      .where(and(where, visibleMember(viewer, events.hostId)));

  const view = (viewer: string | null, r: Awaited<ReturnType<typeof readEvents>>[number]): EventView => {
    const isHost = r.e.hostId === viewer;
    return {
      id: r.e.id, title: r.e.title, about: r.e.about, startsAt: r.e.startsAt.toISOString(), online: r.e.online,
      place: !r.e.online || isHost || r.isGoing ? r.e.place : null,
      cancelled: r.e.cancelled, hostName: r.hostName, hostHandle: r.hostHandle, going: r.going, isGoing: r.isGoing, isHost,
    };
  };

  app.get("/v1/events", { schema: { querystring: EventsQuery, response: { 200: z.array(EventView), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (req.query.scope === "mine") {
      if (!viewer) return reply.code(401).send(signInFirst);
      const mine = or(eq(events.hostId, viewer),
        sql`exists (select 1 from ${eventAttendees} where ${eventAttendees.eventId} = ${events.id} and ${eventAttendees.userId} = ${viewer})`);
      return (await readEvents(viewer, mine).orderBy(desc(events.startsAt)).limit(100)).map((r) => view(viewer, r));
    }
    const upcoming = and(gte(events.startsAt, sql`now()`), eq(events.cancelled, false));
    return (await readEvents(viewer, upcoming).orderBy(asc(events.startsAt), asc(events.id)).limit(100)).map((r) => view(viewer, r));
  });

  app.get("/v1/events/:id", { schema: { params: idParams, response: { 200: EventView, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    const [r] = await readEvents(viewer, eq(events.id, req.params.id));
    return r ? view(viewer, r) : reply.code(404).send(notFound);
  });

  app.post("/v1/events", { schema: { body: CreateEventBody, response: { 201: z.object({ id: z.uuid() }), ...errors } } }, async (req, reply) => {
    const hostId = await viewerId(req);
    if (!hostId) return reply.code(401).send(signInFirst);
    const startsAt = new Date(req.body.startsAt);
    if (startsAt.getTime() < Date.now()) return reply.code(400).send({ error: "starts_in_past" });
    if (req.body.online && !/^https:\/\//i.test(req.body.place)) return reply.code(400).send({ error: "link_must_be_https" });
    await ownProfile(db, hostId);
    const [row] = await db.insert(events).values({ ...req.body, startsAt, hostId }).returning({ id: events.id });
    await db.insert(eventAttendees).values({ eventId: row!.id, userId: hostId });
    return reply.code(201).send(row!);
  });

  app.post("/v1/events/:id/cancel", { schema: { params: idParams, response: { 200: Done, ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    const hit = await db.update(events).set({ cancelled: true })
      .where(and(eq(events.id, req.params.id), eq(events.hostId, userId))).returning({ id: events.id });
    return hit.length ? done : reply.code(404).send(notFound);
  });

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/events/:id/rsvp",
      schema: { params: idParams, response: { 200: Done, ...errors } },
      async handler(req, reply) {
        const userId = await viewerId(req);
        if (!userId) return reply.code(401).send(signInFirst);
        const [r] = await readEvents(userId, eq(events.id, req.params.id));
        if (!r) return reply.code(404).send(notFound);
        if (method === "DELETE") {
          if (r.e.hostId === userId) return reply.code(409).send({ error: "host_attends" });
          await db.delete(eventAttendees).where(and(eq(eventAttendees.eventId, r.e.id), eq(eventAttendees.userId, userId)));
          return done;
        }
        if (r.e.cancelled) return reply.code(409).send({ error: "event_cancelled" });
        if (r.e.startsAt.getTime() < Date.now()) return reply.code(409).send({ error: "event_over" });
        await db.insert(eventAttendees).values({ eventId: r.e.id, userId }).onConflictDoNothing();
        return done;
      },
    });
  }

  // Saved items

  const saveParams = z.object({ kind: SaveKind, id: z.uuid() });
  const canSave = async (kind: SaveKind, id: string, viewer: string) => {
    if (kind === "post") return Boolean(await readablePost(db, id, viewer));
    if (kind === "job") return (await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.id, id), inArray(jobs.state, ["open", "closed"])))).length > 0;
    return (await readEvents(viewer, eq(events.id, id))).length > 0;
  };

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/saves/:kind/:id",
      schema: { params: saveParams, response: { 200: Done, ...errors } },
      async handler(req, reply) {
        const userId = await viewerId(req);
        if (!userId) return reply.code(401).send(signInFirst);
        const { kind, id } = req.params;
        if (method === "DELETE") {
          await db.delete(saves).where(and(eq(saves.userId, userId), eq(saves.kind, kind), eq(saves.targetId, id)));
          return done;
        }
        if (!(await canSave(kind, id, userId))) return reply.code(404).send(notFound);
        await db.insert(saves).values({ userId, kind, targetId: id }).onConflictDoNothing();
        return done;
      },
    });
  }

  app.get("/v1/me/saves", { schema: { response: { 200: z.array(SavedItem), ...errors } } }, async (req, reply) => {
    const userId = await viewerId(req);
    if (!userId) return reply.code(401).send(signInFirst);
    const mine = (kind: SaveKind) => and(eq(saves.userId, userId), eq(saves.kind, kind));
    // Each kind is read through its own visibility rule, so a removed or blocked item quietly drops out.
    const [savedPosts, savedJobs, savedEvents] = await Promise.all([
      db.select({ id: posts.id, title: sql<string>`coalesce(${posts.title}, left(${posts.body}, 120))`, detail: profiles.displayName, savedAt: saves.createdAt })
        .from(saves).innerJoin(posts, eq(posts.id, saves.targetId)).innerJoin(profiles, eq(profiles.userId, posts.authorId))
        .where(and(mine("post"), eq(posts.state, "published"), visibleMember(userId, sql`${posts.authorId}`),
          or(inArray(posts.audience, ["everyone", "members"]), eq(posts.authorId, userId)))),
      db.select({ id: jobs.id, title: jobs.title, detail: companies.name, savedAt: saves.createdAt })
        .from(saves).innerJoin(jobs, eq(jobs.id, saves.targetId)).innerJoin(companies, eq(companies.id, jobs.companyId))
        .where(and(mine("job"), inArray(jobs.state, ["open", "closed"]))),
      db.select({ id: events.id, title: events.title, detail: sql<string>`to_char(${events.startsAt} at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')`, savedAt: saves.createdAt })
        .from(saves).innerJoin(events, eq(events.id, saves.targetId))
        .where(and(mine("event"), visibleMember(userId, events.hostId))),
    ]);
    const tag = <K extends SaveKind>(kind: K, rows: { id: string; title: string; detail: string | null; savedAt: Date }[]) =>
      rows.map((r) => ({ kind, id: r.id, title: r.title, detail: r.detail, savedAt: r.savedAt.toISOString() }));
    return [...tag("post", savedPosts), ...tag("job", savedJobs), ...tag("event", savedEvents)]
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  });
};
