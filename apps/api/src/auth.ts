import type { FastifyInstance, FastifyRequest } from "fastify";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import { schema, type Db } from "@relay/db";

/** `joined` runs once for each new account; a failure there never undoes the sign-up. */
export function createAuth(db: Db, joined: (userId: string) => Promise<void> = async () => {}) {
  return betterAuth({
    basePath: "/v1/auth",
    baseURL: process.env.AUTH_URL ?? "http://localhost:4000",
    secret: process.env.AUTH_SECRET ?? (process.env.NODE_ENV === "production" ? undefined : "dev-only-secret-change-me-0123456789"),
    trustedOrigins: (process.env.WEB_ORIGIN ?? "http://localhost:3000").split(","),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.users, session: schema.sessions, account: schema.accounts, verification: schema.verifications },
    }),
    advanced: { database: { generateId: "uuid" } },
    user: { additionalFields: { isAdult: { type: "boolean", required: true, input: true } } },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (user.isAdult !== true) {
              throw new APIError("BAD_REQUEST", { code: "ADULTS_ONLY", message: "Relay is for people aged 18 and over" });
            }
          },
          after: (user) => joined(user.id),
        },
      },
    },
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: process.env.NODE_ENV === "production" },
    telemetry: { enabled: false },
  });
}
export type Auth = ReturnType<typeof createAuth>;

/** Mounts Better Auth's handler at /v1/auth/* by bridging Fastify to the Fetch API. */
export function mountAuth(app: FastifyInstance, auth: Auth) {
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    async handler(req, reply) {
      const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
      const res = await auth.handler(new Request(url, {
        method: req.method,
        headers: fromNodeHeaders(req.headers),
        body: req.body ? JSON.stringify(req.body) : undefined,
      }));
      reply.status(res.status);
      res.headers.forEach((v, k) => { if (k !== "set-cookie") reply.header(k, v); });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.send(res.body ? await res.text() : null);
    },
  });
}

/**
 * The signed-in member for this request: a Better Auth session cookie, or (outside
 * production only, for tests and local tools) the x-relay-dev-user header.
 */
export async function viewerId(auth: Auth, req: FastifyRequest): Promise<string | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (session) return session.user.id;
  if (process.env.NODE_ENV === "production") return null;
  const raw = req.headers["x-relay-dev-user"];
  return typeof raw === "string" && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
}
