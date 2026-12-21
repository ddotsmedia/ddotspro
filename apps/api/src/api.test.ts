import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

describe.skipIf(!url)("API against PostgreSQL", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db);
  const as = (id: string) => ({ "x-relay-dev-user": id });

  beforeAll(async () => {
    await pool.query("truncate users cascade");
    await db.insert(schema.users).values([A, B, C].map((id, i) => ({ id, email: `m${i}@example.com`, state: "active" as const })));
    await db.insert(schema.profiles).values([
      { userId: A, handle: "leila-nasser", displayName: "Leila Nasser", headline: "Revenue accountant", location: "Dubai", locationAudience: "connections", openToWork: true },
      { userId: B, handle: "noor-aziz", displayName: "Noor Aziz" },
      { userId: C, handle: "blocked-person", displayName: "Blocked Person" },
    ]);
    await db.insert(schema.follows).values({ followerId: B, followeeId: A });
    await db.insert(schema.blocks).values({ blockerId: A, blockedId: C });
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("hides connections-only and recruiter-only fields from a guest", async () => {
    const res = await app.inject({ url: "/v1/profiles/Leila-Nasser" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ headline: "Revenue accountant", location: null, openToWork: null });
  });

  it("answers a blocked viewer as if the profile did not exist", async () => {
    const res = await app.inject({ url: "/v1/profiles/leila-nasser", headers: as(C) });
    expect(res.statusCode).toBe(404);
  });

  it("creates one post per idempotency key and refuses a changed body", async () => {
    const send = (body: object) => app.inject({ method: "POST", url: "/v1/posts", headers: { ...as(A), "idempotency-key": "k1" }, payload: body });
    const first = await send({ body: "Hello Relay" });
    const again = await send({ body: "Hello Relay" });
    expect(first.statusCode).toBe(201);
    expect(again.json().id).toBe(first.json().id);
    expect((await send({ body: "Different" })).statusCode).toBe(409);
  });

  it("pages the following feed once per item and keeps blocked authors out", async () => {
    for (let i = 0; i < 5; i++) await app.inject({ method: "POST", url: "/v1/posts", headers: as(A), payload: { body: `Post ${i}` } });
    await app.inject({ method: "POST", url: "/v1/posts", headers: as(C), payload: { body: "From a blocked account" } });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = cursor ? `&cursor=${cursor}` : "";
      const res = await app.inject({ url: `/v1/feed?tab=following&limit=2${q}`, headers: as(B) });
      const page = res.json();
      seen.push(...page.items.map((p: { id: string }) => p.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.length).toBe(6);
    expect(new Set(seen).size).toBe(6);
    const forA = await app.inject({ url: "/v1/feed?tab=for_you&limit=50", headers: as(A) });
    expect(forA.json().items.some((p: { authorId: string }) => p.authorId === C)).toBe(false);
  });

  it("requires a signed-in member to post", async () => {
    expect((await app.inject({ method: "POST", url: "/v1/posts", payload: { body: "x" } })).statusCode).toBe(401);
  });

  it("signs up with email and password, then uses the session cookie", async () => {
    const up = await app.inject({
      method: "POST", url: "/v1/auth/sign-up/email",
      headers: { origin: "http://localhost:3000" },
      payload: { name: "Sara Haddad", email: "sara@example.com", password: "correct-horse-battery" },
    });
    expect(up.statusCode).toBe(200);
    const cookie = up.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const me = await app.inject({ url: "/v1/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().userId).toMatch(/^[0-9a-f-]{36}$/);
    const bad = await app.inject({
      method: "POST", url: "/v1/auth/sign-in/email",
      headers: { origin: "http://localhost:3000" },
      payload: { email: "sara@example.com", password: "wrong-password-123" },
    });
    expect(bad.statusCode).toBe(401);
    expect((await app.inject({ url: "/v1/me" })).statusCode).toBe(401);
  });
});
