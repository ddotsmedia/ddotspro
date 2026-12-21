import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, schema, sql, type Db } from "@relay/db";
import { verifyUnsubscribeToken } from "@relay/notify";

const { notifications, notificationSettings, profiles } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody };
const Settings = z.object({ digest: z.enum(["off", "daily", "weekly"]), unsubscribed: z.boolean() });

interface Opts { db: Db; viewerId: (req: FastifyRequest) => Promise<string | null> }

export const notificationRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, viewerId }) => {
  app.get("/v1/notifications", {
    schema: {
      response: {
        200: z.object({
          unread: z.number().int(),
          items: z.array(z.object({
            id: z.string(), kind: z.string(), subjectId: z.string().nullable(), read: z.boolean(), createdAt: z.string(),
            actor: z.object({ handle: z.string(), name: z.string() }).nullable(),
          })),
        }),
        ...errors,
      },
    },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const [rows, [count]] = await Promise.all([
      db.select({ n: notifications, p: profiles }).from(notifications).leftJoin(profiles, eq(profiles.userId, notifications.actorId))
        .where(eq(notifications.userId, viewer)).orderBy(desc(notifications.createdAt)).limit(50),
      db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, viewer), isNull(notifications.readAt))),
    ]);
    return {
      unread: count?.n ?? 0,
      items: rows.map(({ n, p }) => ({
        id: n.id, kind: n.kind, subjectId: n.subjectId, read: Boolean(n.readAt), createdAt: n.createdAt.toISOString(),
        actor: p ? { handle: p.handle, name: p.displayName } : null,
      })),
    };
  });

  app.post("/v1/notifications/read", {
    schema: { body: z.object({ ids: z.array(z.uuid()).max(100).optional() }), response: { 204: z.null(), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const mine = and(eq(notifications.userId, viewer), isNull(notifications.readAt));
    await db.update(notifications).set({ readAt: new Date() })
      .where(req.body.ids ? and(mine, inArray(notifications.id, req.body.ids)) : mine);
    return reply.code(204).send(null);
  });

  const readSettings = async (userId: string) => {
    const [s] = await db.select().from(notificationSettings).where(eq(notificationSettings.userId, userId)).limit(1);
    return { digest: s?.digest ?? ("weekly" as const), unsubscribed: Boolean(s?.unsubscribedAt) };
  };

  app.get("/v1/notifications/settings", { schema: { response: { 200: Settings, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    return viewer ? readSettings(viewer) : reply.code(401).send({ error: "sign_in_required" });
  });

  /** Choosing a digest frequency again is an explicit opt back in, so it clears an unsubscribe. */
  app.patch("/v1/notifications/settings", {
    schema: { body: z.object({ digest: z.enum(["off", "daily", "weekly"]) }), response: { 200: Settings, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    await db.insert(notificationSettings).values({ userId: viewer, digest: req.body.digest })
      .onConflictDoUpdate({ target: notificationSettings.userId, set: { digest: req.body.digest, unsubscribedAt: null } });
    return readSettings(viewer);
  });

  /** One-click unsubscribe from the email footer (RFC 8058 sends POST; a browser click sends GET). */
  for (const method of ["GET", "POST"] as const) {
    app.route({
      method, url: "/v1/notifications/unsubscribe",
      schema: { querystring: z.object({ token: z.string().max(200) }), response: { 200: z.object({ unsubscribed: z.literal(true) }), ...errors } },
      async handler(req, reply) {
        const userId = verifyUnsubscribeToken(req.query.token);
        if (!userId) return reply.code(400).send({ error: "invalid_token" });
        const now = new Date();
        await db.insert(notificationSettings).values({ userId, unsubscribedAt: now })
          .onConflictDoUpdate({ target: notificationSettings.userId, set: { unsubscribedAt: now } });
        return { unsubscribed: true as const };
      },
    });
  }
};
