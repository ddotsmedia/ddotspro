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
      payload: { name: "Sara Haddad", email: "sara@example.com", password: "correct-horse-battery", isAdult: true },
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
    // A new member has a profile from the start, so they can post straight away.
    const post = await app.inject({ method: "POST", url: "/v1/posts", headers: { cookie }, payload: { body: "First post" } });
    expect(post.json()).toMatchObject({ authorName: "Sara Haddad", isMine: true });
  });

  it("refuses sign-up without the 18 or over statement", async () => {
    for (const extra of [{}, { isAdult: false }]) {
      const res = await app.inject({
        method: "POST", url: "/v1/auth/sign-up/email",
        headers: { origin: "http://localhost:3000" },
        payload: { name: "Kid", email: "kid@example.com", password: "correct-horse-battery", ...extra },
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("creates one post when the same request arrives several times at once", async () => {
    const headers = { ...as(A), "idempotency-key": "at-once" };
    const all = await Promise.all([1, 2, 3, 4].map(() => app.inject({ method: "POST", url: "/v1/posts", headers, payload: { body: "Once" } })));
    expect(all.map((r) => r.statusCode)).toEqual([201, 201, 201, 201]);
    expect(new Set(all.map((r) => r.json().id)).size).toBe(1);
  });

  it("applies a post's audience to its page, its author's page and the guest preview", async () => {
    const made = await app.inject({ method: "POST", url: "/v1/posts", headers: as(A), payload: { body: "For members", audience: "members" } });
    const id = made.json().id;
    const ids = async (query: string, headers = {}) =>
      (await app.inject({ url: `/v1/profiles/leila-nasser/posts?limit=50${query}`, headers })).json().items.map((p: { id: string }) => p.id);
    expect((await app.inject({ url: `/v1/posts/${id}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/posts/${id}`, headers: as(C) })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/posts/${id}`, headers: as(B) })).statusCode).toBe(200);
    expect(await ids("")).not.toContain(id);
    expect(await ids("&as=guest", as(A))).not.toContain(id);
    expect(await ids("", as(B))).toContain(id);

    expect((await app.inject({ method: "DELETE", url: `/v1/posts/${id}`, headers: as(B) })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/v1/posts/${id}`, headers: as(A) })).statusCode).toBe(200);
    expect((await app.inject({ url: `/v1/posts/${id}`, headers: as(A) })).statusCode).toBe(404);
  });

  it("saves profile edits and hides a private headline everywhere", async () => {
    const patch = (payload: object) => app.inject({ method: "PATCH", url: "/v1/me/profile", headers: as(B), payload });
    const audiences = { headline: "only_me", about: "everyone", location: "members", openToWork: "only_me" };
    const saved = await patch({ headline: "Secret headline", about: "Hello", audiences });
    expect(saved.json().profile).toMatchObject({ headline: "Secret headline", isMe: true });
    const post = await app.inject({ method: "POST", url: "/v1/posts", headers: as(B), payload: { body: "Visible" } });
    for (const url of ["/v1/profiles/noor-aziz", "/v1/profiles/noor-aziz/posts", `/v1/posts/${post.json().id}`, "/v1/feed?tab=for_you"]) {
      const res = await app.inject({ url, headers: as(A) });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain("Secret headline");
    }
    expect((await patch({ handle: "leila-nasser" })).statusCode).toBe(409);
    expect((await patch({ handle: "admin" })).statusCode).toBe(400);
    expect((await patch({ userId: A })).statusCode).toBe(400);
  });

  it("takes deleted posts and newly private headlines out of search", async () => {
    const find = async (q: string) => (await app.inject({ url: `/v1/search?q=${q}` })).json().items.length;
    const patch = (payload: object) => app.inject({ method: "PATCH", url: "/v1/me/profile", headers: as(A), payload });
    const audiences = { headline: "everyone", about: "everyone", location: "members", openToWork: "only_me" };
    await patch({ headline: "Findablehead", audiences });
    const post = await app.inject({ method: "POST", url: "/v1/posts", headers: as(A), payload: { body: "Findablepost" } });
    expect([await find("findablehead"), await find("findablepost")]).toEqual([1, 1]);
    await patch({ audiences: { ...audiences, headline: "members" } });
    await app.inject({ method: "DELETE", url: `/v1/posts/${post.json().id}`, headers: as(A) });
    expect([await find("findablehead"), await find("findablepost")]).toEqual([0, 0]);
  });

  it("follows and unfollows, but not across a block or yourself", async () => {
    const follow = (method: "PUT" | "DELETE", handle: string, id: string) =>
      app.inject({ method, url: `/v1/profiles/${handle}/follow`, headers: as(id) });
    expect((await follow("PUT", "noor-aziz", A)).json().isFollowing).toBe(true);
    expect((await follow("PUT", "noor-aziz", A)).statusCode).toBe(200);
    expect((await follow("DELETE", "noor-aziz", A)).json().isFollowing).toBe(false);
    expect((await follow("PUT", "leila-nasser", C)).statusCode).toBe(404);
    expect((await follow("PUT", "leila-nasser", A)).statusCode).toBe(400);
  });

  it("pages through posts with equal times once each, and refuses a broken cursor", async () => {
    const createdAt = new Date();
    await db.insert(schema.posts).values(Array.from({ length: 25 }, (_, i) => ({ authorId: C, body: `Tie ${i}`, createdAt })));
    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: { items: { id: string; body: string }[]; nextCursor: string | null } =
        (await app.inject({ url: `/v1/profiles/blocked-person/posts?limit=7${cursor && `&cursor=${cursor}`}` })).json();
      seen.push(...page.items.filter((p) => p.body.startsWith("Tie")).map((p) => p.id));
      cursor = page.nextCursor;
    }
    expect(seen.length).toBe(25);
    expect(new Set(seen).size).toBe(25);
    const bad = Buffer.from("2026-01-01T00:00:00Z|nonsense").toString("base64url");
    expect((await app.inject({ url: `/v1/feed?cursor=${bad}`, headers: as(A) })).statusCode).toBe(400);
  });
});
