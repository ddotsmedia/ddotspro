import { EventEmitter } from "node:events";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, lt, or, schema, sql, type Db } from "@relay/db";
import { decodeCursor, encodeCursor, orderedPair } from "@relay/domain";
import { notify } from "@relay/notify";
import { notBlocked } from "./posts.js";
import { PeopleList, RelationshipView, SuggestionList } from "@relay/contracts";
import { findByHandle, relationship } from "./members.js";

const { blocks, connections, conversations, follows, messages, mutes, profiles } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };
const handleParams = z.object({ handle: z.string() });

const ConnectionView = z.object({ state: z.enum(["none", "pending_outgoing", "pending_incoming", "connected"]) });
const MessageView = z.object({ id: z.string(), conversationId: z.string(), senderId: z.string(), body: z.string(), createdAt: z.string() });
const ConversationView = z.object({
  id: z.string(),
  with: z.object({ userId: z.string(), handle: z.string(), name: z.string() }),
  state: z.enum(["requested", "accepted", "declined"]),
  /** True when the other member asked and the viewer has not answered yet. */
  awaitingMe: z.boolean(),
  lastMessageAt: z.string(),
});

/**
 * Live delivery. In-process for one API instance; swap for Valkey pub/sub when the API scales out.
 * Messages are always stored before an event is emitted.
 */
export type LiveEvent =
  | { type: "message"; message: z.infer<typeof MessageView> }
  | { type: "message_request"; conversationId: string; from: string }
  | { type: "request_accepted"; conversationId: string };
export const live = new EventEmitter().setMaxListeners(0);
const deliver = (userId: string, event: LiveEvent) => live.emit(userId, event);

const Note = z.object({ note: z.string().trim().max(300) });
/** The optional note sent with a connection request; a missing or invalid body means no note. */
const noteOf = (body: unknown) => Note.safeParse(body).data?.note ?? null;

interface Opts { db: Db; viewerId: (req: FastifyRequest) => Promise<string | null> }

export const socialRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, viewerId }) => {
  /** Resolves a handle for the viewer; someone in a block relationship does not exist to them. */
  async function target(handle: string, viewer: string) {
    const p = await findByHandle(db, handle);
    if (!p || p.userId === viewer) return null;
    const rel = await relationship(db, viewer, p.userId);
    return rel.isBlocked ? null : { profile: p, rel };
  }

  const pairWhere = (a: string, b: string) => {
    const [low, high] = orderedPair(a, b);
    return and(eq(connections.userLow, low), eq(connections.userHigh, high));
  };

  async function connectionState(viewer: string, other: string): Promise<z.infer<typeof ConnectionView>> {
    const [c] = await db.select().from(connections).where(pairWhere(viewer, other)).limit(1);
    if (!c || c.state === "declined" || c.state === "withdrawn") return { state: "none" };
    if (c.state === "accepted") return { state: "connected" };
    return { state: c.requestedBy === viewer ? "pending_outgoing" : "pending_incoming" };
  }

  // ---- Connections -------------------------------------------------------------------------
  app.put("/v1/people/:handle/connection", { schema: { params: handleParams, response: { 200: ConnectionView, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const t = await target(req.params.handle, viewer);
    if (!t) return reply.code(404).send({ error: "not_found" });
    const other = t.profile.userId;
    const [c] = await db.select().from(connections).where(pairWhere(viewer, other)).limit(1);
    const [low, high] = orderedPair(viewer, other);
    if (!c) {
      await db.insert(connections).values({ userLow: low, userHigh: high, requestedBy: viewer, note: noteOf(req.body) }).onConflictDoNothing();
      await notify(db, { userId: other, kind: "connection_request", actorId: viewer, dedupeKey: `connection_request:${viewer}` });
    } else if (c.state === "pending" && c.requestedBy !== viewer) {
      await db.update(connections).set({ state: "accepted", updatedAt: new Date() }).where(pairWhere(viewer, other));
      await notify(db, { userId: other, kind: "connection_accepted", actorId: viewer, dedupeKey: `connection_accepted:${viewer}` });
    } else if (c.state === "declined" && c.requestedBy === viewer) {
      // The other member said no; asking again is not allowed (they can still ask you).
      return reply.code(409).send({ error: "request_declined" });
    } else if (c.state === "declined" || c.state === "withdrawn") {
      await db.update(connections).set({ state: "pending", requestedBy: viewer, note: noteOf(req.body), updatedAt: new Date() }).where(pairWhere(viewer, other));
    }
    return connectionState(viewer, other);
  });

  app.delete("/v1/people/:handle/connection", { schema: { params: handleParams, response: { 200: ConnectionView, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const t = await target(req.params.handle, viewer);
    if (!t) return reply.code(404).send({ error: "not_found" });
    const other = t.profile.userId;
    const [c] = await db.select().from(connections).where(pairWhere(viewer, other)).limit(1);
    if (c?.state === "accepted") await db.delete(connections).where(pairWhere(viewer, other));
    else if (c?.state === "pending") {
      await db.update(connections).set({ state: c.requestedBy === viewer ? "withdrawn" : "declined", updatedAt: new Date() }).where(pairWhere(viewer, other));
    }
    return { state: "none" as const };
  });

  app.get("/v1/people/:handle/relationship", { schema: { params: handleParams, response: { 200: RelationshipView, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const t = await target(req.params.handle, viewer);
    if (!t) return reply.code(404).send({ error: "not_found" });
    const [muted] = await db.select().from(mutes).where(and(eq(mutes.muterId, viewer), eq(mutes.mutedId, t.profile.userId)));
    return { connection: (await connectionState(viewer, t.profile.userId)).state, isMuted: Boolean(muted) };
  });

  const person = { handle: profiles.handle, name: profiles.displayName };

  app.get("/v1/network/connections", { schema: { response: { 200: PeopleList, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const items = await db.select(person).from(connections)
      .innerJoin(profiles, sql`${profiles.userId} = case when ${connections.userLow} = ${viewer} then ${connections.userHigh} else ${connections.userLow} end`)
      .where(and(eq(connections.state, "accepted"), or(eq(connections.userLow, viewer), eq(connections.userHigh, viewer))))
      .orderBy(profiles.displayName).limit(500);
    return { items };
  });

  /** People to follow: those who share networks first, then those followed most. Nobody already followed, connected, muted or blocked. */
  app.get("/v1/network/suggestions", { schema: { response: { 200: SuggestionList, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const m = schema.communityMembers;
    // Written with table names: in a one-table select, column references lose theirs, and both tables have a user_id.
    const shared = sql<number>`(select count(*)::int from ${m} theirs join ${m} mine on mine.community_id = theirs.community_id
      where theirs.user_id = profiles.user_id and mine.user_id = ${viewer})`;
    const followers = sql`(select count(*) from ${follows} where ${follows.followeeId} = ${profiles.userId})`;
    const items = await db.select({
      ...person,
      headline: sql<string | null>`case when ${profiles.headlineAudience} in ('everyone', 'members') then nullif(${profiles.headline}, '') end`,
      sharedNetworks: shared,
    }).from(profiles).where(and(
      sql`${profiles.userId} <> ${viewer}`,
      notBlocked(viewer, profiles.userId),
      sql`not exists (select 1 from ${follows} where ${follows.followerId} = ${viewer} and ${follows.followeeId} = ${profiles.userId})`,
      sql`not exists (select 1 from ${mutes} where ${mutes.muterId} = ${viewer} and ${mutes.mutedId} = ${profiles.userId})`,
      sql`not exists (select 1 from ${connections} where ${connections.userLow} = least(${profiles.userId}, ${viewer}::uuid) and ${connections.userHigh} = greatest(${profiles.userId}, ${viewer}::uuid))`,
    )).orderBy(desc(shared), desc(followers), desc(sql`${profiles.headline} is not null`), desc(profiles.createdAt)).limit(5);
    return { items };
  });

  /** Only the people this member blocked. Being blocked by someone is never shown. */
  app.get("/v1/me/blocks", { schema: { response: { 200: PeopleList, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const items = await db.select(person).from(blocks).innerJoin(profiles, eq(profiles.userId, blocks.blockedId))
      .where(eq(blocks.blockerId, viewer)).orderBy(profiles.displayName).limit(500);
    return { items };
  });

  app.get("/v1/network/requests", { schema: { response: { 200: z.object({ items: z.array(z.object({ userId: z.string(), handle: z.string(), name: z.string(), note: z.string().nullable(), createdAt: z.string() })) }), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const rows = await db.select({ c: connections, p: profiles }).from(connections)
      .innerJoin(profiles, eq(profiles.userId, connections.requestedBy))
      .where(and(eq(connections.state, "pending"), sql`${connections.requestedBy} <> ${viewer}`, or(eq(connections.userLow, viewer), eq(connections.userHigh, viewer))))
      .orderBy(desc(connections.updatedAt)).limit(100);
    return { items: rows.map(({ c, p }) => ({ userId: p.userId, handle: p.handle, name: p.displayName, note: c.note, createdAt: c.updatedAt.toISOString() })) };
  });

  // ---- Block and mute ----------------------------------------------------------------------
  app.put("/v1/people/:handle/block", { schema: { params: handleParams, response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const [p] = await db.select().from(profiles).where(eq(sql`lower(${profiles.handle})`, req.params.handle.toLowerCase())).limit(1);
    if (!p || p.userId === viewer) return reply.code(404).send({ error: "not_found" });
    const other = p.userId;
    // A block cancels requests, connections and follows in both directions.
    await db.transaction(async (tx) => {
      await tx.insert(blocks).values({ blockerId: viewer, blockedId: other }).onConflictDoNothing();
      await tx.delete(connections).where(pairWhere(viewer, other));
      await tx.delete(follows).where(or(and(eq(follows.followerId, viewer), eq(follows.followeeId, other)), and(eq(follows.followerId, other), eq(follows.followeeId, viewer))));
    });
    return reply.code(204).send(null);
  });

  app.delete("/v1/people/:handle/block", { schema: { params: handleParams, response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const [p] = await db.select().from(profiles).where(eq(sql`lower(${profiles.handle})`, req.params.handle.toLowerCase())).limit(1);
    if (p) await db.delete(blocks).where(and(eq(blocks.blockerId, viewer), eq(blocks.blockedId, p.userId)));
    return reply.code(204).send(null);
  });

  for (const method of ["PUT", "DELETE"] as const) {
    app.route({
      method, url: "/v1/people/:handle/mute",
      schema: { params: handleParams, response: { 204: z.null(), ...errors } },
      async handler(req, reply) {
        const viewer = await viewerId(req);
        if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
        const t = await target(req.params.handle, viewer);
        if (!t) return reply.code(404).send({ error: "not_found" });
        if (method === "PUT") await db.insert(mutes).values({ muterId: viewer, mutedId: t.profile.userId }).onConflictDoNothing();
        else await db.delete(mutes).where(and(eq(mutes.muterId, viewer), eq(mutes.mutedId, t.profile.userId)));
        return reply.code(204).send(null);
      },
    });
  }

  // ---- Messaging ---------------------------------------------------------------------------
  const viewMessage = (m: typeof messages.$inferSelect) => ({ id: m.id, conversationId: m.conversationId, senderId: m.senderId, body: m.body, createdAt: m.createdAt.toISOString() });
  const otherIn = (c: typeof conversations.$inferSelect, me: string) => (c.userLow === me ? c.userHigh : c.userLow);

  app.post("/v1/messages", {
    schema: {
      body: z.object({ to: z.string(), clientId: z.string().min(8).max(64), body: z.string().trim().min(1).max(5_000) }),
      response: { 201: MessageView.extend({ delivered: z.boolean() }), ...errors },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const t = await target(req.body.to, viewer);
    if (!t) return reply.code(404).send({ error: "not_found" });
    const other = t.profile.userId;
    const [low, high] = orderedPair(viewer, other);

    const result = await db.transaction(async (tx) => {
      await tx.insert(conversations).values({ userLow: low, userHigh: high, requestedBy: viewer, state: t.rel.isConnected ? "accepted" : "requested" }).onConflictDoNothing();
      const [c] = await tx.select().from(conversations).where(and(eq(conversations.userLow, low), eq(conversations.userHigh, high))).for("update");
      const conv = c!;
      if (conv.state === "declined") return { error: "request_declined" as const };
      if (conv.state === "requested" && conv.requestedBy !== viewer) {
        if (!t.rel.isConnected) return { error: "accept_request_first" as const };
        await tx.update(conversations).set({ state: "accepted" }).where(eq(conversations.id, conv.id));
        conv.state = "accepted";
      }
      const [inserted] = await tx.insert(messages).values({ conversationId: conv.id, senderId: viewer, clientId: req.body.clientId, body: req.body.body })
        .onConflictDoNothing().returning();
      if (!inserted) {
        const [existing] = await tx.select().from(messages).where(and(eq(messages.senderId, viewer), eq(messages.clientId, req.body.clientId))).limit(1);
        return { message: existing!, conv, fresh: false };
      }
      await tx.update(conversations).set({ lastMessageAt: inserted.createdAt }).where(eq(conversations.id, conv.id));
      return { message: inserted, conv, fresh: true };
    });
    if ("error" in result) return reply.code(409).send({ error: result.error! });
    const view = viewMessage(result.message);
    const delivered = result.conv.state === "accepted";
    if (result.fresh) {
      if (delivered) deliver(other, { type: "message", message: view });
      else if (result.conv.requestedBy === viewer) {
        deliver(other, { type: "message_request", conversationId: result.conv.id, from: viewer });
        await notify(db, { userId: other, kind: "message_request", actorId: viewer, subjectId: result.conv.id, dedupeKey: `message_request:${result.conv.id}` });
      }
    }
    return reply.code(201).send({ ...view, delivered });
  });

  async function myConversation(id: string, viewer: string) {
    const [c] = await db.select().from(conversations).where(and(eq(conversations.id, id), or(eq(conversations.userLow, viewer), eq(conversations.userHigh, viewer)))).limit(1);
    if (!c) return null;
    const rel = await relationship(db, viewer, otherIn(c, viewer));
    return rel.isBlocked ? null : c;
  }

  for (const answer of ["accept", "decline"] as const) {
    app.post(`/v1/conversations/:id/${answer}`, { schema: { params: z.object({ id: z.uuid() }), response: { 200: z.object({ state: z.string() }), ...errors } } }, async (req, reply) => {
      const viewer = await viewerId(req);
      if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
      const c = await myConversation(req.params.id, viewer);
      if (!c) return reply.code(404).send({ error: "not_found" });
      if (c.state !== "requested" || c.requestedBy === viewer) return reply.code(409).send({ error: "nothing_to_answer" });
      const state = answer === "accept" ? "accepted" : "declined";
      await db.update(conversations).set({ state }).where(and(eq(conversations.id, c.id), eq(conversations.state, "requested")));
      if (state === "accepted") deliver(c.requestedBy, { type: "request_accepted", conversationId: c.id });
      return { state };
    });
  }

  app.get("/v1/conversations", { schema: { response: { 200: z.object({ items: z.array(ConversationView) }), ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const rows = await db.select({ c: conversations, p: profiles }).from(conversations)
      .innerJoin(profiles, sql`${profiles.userId} = case when ${conversations.userLow} = ${viewer} then ${conversations.userHigh} else ${conversations.userLow} end`)
      .where(and(
        or(eq(conversations.userLow, viewer), eq(conversations.userHigh, viewer)),
        // A request I declined disappears from my list; the sender still sees their own thread.
        sql`not (${conversations.state} = 'declined' and ${conversations.requestedBy} <> ${viewer})`,
        sql`not exists (select 1 from ${blocks} where (${blocks.blockerId} = ${viewer} and ${blocks.blockedId} = ${profiles.userId}) or (${blocks.blockerId} = ${profiles.userId} and ${blocks.blockedId} = ${viewer}))`,
      ))
      .orderBy(desc(conversations.lastMessageAt)).limit(100);
    return {
      items: rows.map(({ c, p }) => ({
        id: c.id, with: { userId: p.userId, handle: p.handle, name: p.displayName }, state: c.state,
        awaitingMe: c.state === "requested" && c.requestedBy !== viewer, lastMessageAt: c.lastMessageAt.toISOString(),
      })),
    };
  });

  app.get("/v1/conversations/:id/messages", {
    schema: { params: z.object({ id: z.uuid() }), querystring: z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }), response: { 200: z.object({ items: z.array(MessageView), nextCursor: z.string().nullable() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const c = await myConversation(req.params.id, viewer);
    if (!c || (c.state === "declined" && c.requestedBy !== viewer)) return reply.code(404).send({ error: "not_found" });
    let cursor;
    try { cursor = decodeCursor(req.query.cursor); } catch { return reply.code(400).send({ error: "invalid_cursor" }); }
    const conds = [eq(messages.conversationId, c.id)];
    if (cursor) {
      const at = new Date(cursor.createdAt);
      conds.push(or(lt(messages.createdAt, at), and(eq(messages.createdAt, at), lt(messages.id, cursor.id)))!);
    }
    const rows = await db.select().from(messages).where(and(...conds)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(req.query.limit + 1);
    const page = rows.slice(0, req.query.limit);
    const last = page.at(-1);
    return { items: page.map(viewMessage), nextCursor: rows.length > req.query.limit && last ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) : null };
  });

  /** Live channel: one socket per signed-in device; events are only ever sent after storage. */
  app.get("/v1/live", { websocket: true }, async (socket, req) => {
    const viewer = await viewerId(req);
    if (!viewer) { socket.close(4401, "sign_in_required"); return; }
    const send = (e: LiveEvent) => socket.send(JSON.stringify(e));
    live.on(viewer, send);
    socket.on("close", () => live.off(viewer, send));
    socket.send(JSON.stringify({ type: "ready" }));
  });
};
