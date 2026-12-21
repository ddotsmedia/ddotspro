import type { FastifyRequest } from "fastify";

/**
 * Temporary development identity until Better Auth lands (next foundations ticket).
 * Reads the x-relay-dev-user header ONLY outside production; in production every
 * request is anonymous until real sessions exist, so this can never leak.
 */
export function viewerId(req: FastifyRequest): string | null {
  if (process.env.NODE_ENV === "production") return null;
  const raw = req.headers["x-relay-dev-user"];
  return typeof raw === "string" && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
}
