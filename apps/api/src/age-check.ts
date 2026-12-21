import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, schema, type Db } from "@relay/db";
import { notify } from "@relay/notify";

const { ageChecks, moderators, users } = schema;
const ErrorBody = z.object({ error: z.string() });
const errors = { 400: ErrorBody, 401: ErrorBody, 403: ErrorBody, 404: ErrorBody, 409: ErrorBody };

/** Only these fields ever leave a provider's webhook; everything else in the payload is dropped. */
export interface AgeOutcome { ref: string; outcome: "approved" | "rejected"; meetsMinimumAge: boolean; reasonCode: string | null }

/** A real provider (chosen per launch country) implements this; the sandbox is for development and tests. */
export interface AgeCheckProvider {
  name: string;
  start(userId: string): Promise<{ ref: string; redirectUrl: string }>;
  /** Verifies the webhook signature and returns the outcome, or null when the signature is wrong. */
  readWebhook(rawBody: string, signature: string | undefined): AgeOutcome | null;
}

export function sandboxProvider(secret = process.env.AGE_CHECK_SANDBOX_SECRET ?? "sandbox-secret"): AgeCheckProvider & { sign(body: string): string } {
  const sign = (body: string) => createHmac("sha256", secret).update(body).digest("hex");
  const Payload = z.object({ ref: z.string(), result: z.enum(["approved", "rejected"]), over_minimum_age: z.boolean(), reason: z.string().regex(/^[a-z_]{1,40}$/).optional() });
  return {
    name: "sandbox",
    sign,
    async start() {
      const ref = randomUUID();
      return { ref, redirectUrl: `https://sandbox.age-check.invalid/start/${ref}` };
    },
    readWebhook(rawBody, signature) {
      if (!signature) return null;
      const a = Buffer.from(signature), b = Buffer.from(sign(rawBody));
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      const p = Payload.safeParse(JSON.parse(rawBody));
      if (!p.success) return null;
      return { ref: p.data.ref, outcome: p.data.result === "approved" && p.data.over_minimum_age ? "approved" : "rejected", meetsMinimumAge: p.data.over_minimum_age, reasonCode: p.data.reason ?? null };
    },
  };
}

const Status = z.object({ state: z.enum(["none", "pending", "approved", "rejected", "appealed"]), id: z.string().nullable(), reasonCode: z.string().nullable() });

interface Opts { db: Db; viewerId: (req: FastifyRequest) => Promise<string | null>; providers: AgeCheckProvider[] }

export const ageCheckRoutes: FastifyPluginAsyncZod<Opts> = async (app, { db, viewerId, providers }) => {
  const byName = new Map(providers.map((p) => [p.name, p]));
  const latest = async (userId: string) => (await db.select().from(ageChecks).where(eq(ageChecks.userId, userId)).orderBy(desc(ageChecks.createdAt)).limit(1))[0];

  // The webhook signature is computed over the exact bytes, so keep the raw body for this route.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    if (req.url.startsWith("/v1/age-check/webhook/")) return done(null, body);
    try { done(null, body === "" ? undefined : JSON.parse(body as string)); } catch (err) { done(err as Error); }
  });

  app.get("/v1/age-check", { schema: { response: { 200: Status, ...errors } } }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const c = await latest(viewer);
    return c ? { state: c.state, id: c.id, reasonCode: c.reasonCode } : { state: "none" as const, id: null, reasonCode: null };
  });

  app.post("/v1/age-check", {
    schema: { querystring: z.object({ provider: z.string().default("sandbox") }), response: { 201: z.object({ id: z.string(), redirectUrl: z.string() }), ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const provider = byName.get(req.query.provider);
    if (!provider) return reply.code(400).send({ error: "unknown_provider" });
    const c = await latest(viewer);
    if (c && c.state !== "rejected") return reply.code(409).send({ error: `already_${c.state}` });
    const started = await provider.start(viewer);
    const [row] = await db.insert(ageChecks).values({ userId: viewer, provider: provider.name, providerRef: started.ref }).returning({ id: ageChecks.id });
    return reply.code(201).send({ id: row!.id, redirectUrl: started.redirectUrl });
  });

  app.post("/v1/age-check/webhook/:provider", { schema: { params: z.object({ provider: z.string() }), response: { 204: z.null(), ...errors } } }, async (req, reply) => {
    const provider = byName.get(req.params.provider);
    if (!provider) return reply.code(404).send({ error: "not_found" });
    const sig = req.headers["x-signature"];
    const outcome = provider.readWebhook(typeof req.body === "string" ? req.body : "", typeof sig === "string" ? sig : undefined);
    if (!outcome) return reply.code(401).send({ error: "bad_signature" });
    const [c] = await db.update(ageChecks)
      .set({ state: outcome.outcome, meetsMinimumAge: outcome.meetsMinimumAge, reasonCode: outcome.reasonCode, decidedAt: new Date() })
      .where(and(eq(ageChecks.provider, provider.name), eq(ageChecks.providerRef, outcome.ref), eq(ageChecks.state, "pending")))
      .returning();
    if (c?.state === "approved") await db.update(users).set({ ageCheckedAt: new Date() }).where(eq(users.id, c.userId));
    return reply.code(204).send(null);
  });

  app.post("/v1/age-check/appeal", {
    schema: { body: z.object({ text: z.string().trim().min(10).max(2_000) }), response: { 200: Status, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const c = await latest(viewer);
    if (!c || c.state !== "rejected") return reply.code(409).send({ error: "nothing_to_appeal" });
    await db.update(ageChecks).set({ state: "appealed", appealText: req.body.text }).where(eq(ageChecks.id, c.id));
    return { state: "appealed" as const, id: c.id, reasonCode: c.reasonCode };
  });

  /** A global moderator decides an appeal, typically after a manual check with the provider. */
  app.post("/v1/age-check/:id/appeal-decision", {
    schema: { params: z.object({ id: z.uuid() }), body: z.object({ outcome: z.enum(["approved", "rejected"]) }), response: { 200: Status, ...errors } },
  }, async (req, reply) => {
    const viewer = await viewerId(req);
    if (!viewer) return reply.code(401).send({ error: "sign_in_required" });
    const [mod] = await db.select().from(moderators).where(and(eq(moderators.userId, viewer), eq(moderators.scope, "global"))).limit(1);
    if (!mod) return reply.code(403).send({ error: "not_allowed" });
    const [c] = await db.update(ageChecks).set({ state: req.body.outcome, decidedAt: new Date(), decidedBy: viewer })
      .where(and(eq(ageChecks.id, req.params.id), eq(ageChecks.state, "appealed"))).returning();
    if (!c) return reply.code(404).send({ error: "not_found" });
    if (c.state === "approved") await db.update(users).set({ ageCheckedAt: new Date() }).where(eq(users.id, c.userId));
    await notify(db, { userId: c.userId, kind: "moderation", subjectId: c.id, dedupeKey: `age-appeal:${c.id}` });
    return { state: c.state, id: c.id, reasonCode: c.reasonCode };
  });
};
