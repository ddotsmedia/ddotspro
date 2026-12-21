import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { memoryIndex, sync } from "@relay/search";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const [AUTHOR, REPORTER, MOD, MOD2, COMMUNITY_MOD, FOLLOWER] = [1, 2, 3, 4, 5, 6].map((n) => `00000000-0000-4000-8000-0000000000a${n}`) as [string, string, string, string, string, string];

describe.skipIf(!url)("safety: reports, moderation, appeals, audit", () => {
  const { db, pool } = createDb(url);
  const index = memoryIndex();
  const app = buildApp(db, index);
  const call = (method: "GET" | "POST", path: string, who: string, payload?: object) =>
    app.inject({ method, url: path, headers: { "x-relay-dev-user": who }, ...(payload ? { payload } : {}) });
  let postId = "", actionId = "";

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    const ids = [AUTHOR, REPORTER, MOD, MOD2, COMMUNITY_MOD, FOLLOWER];
    await db.insert(schema.users).values(ids.map((id, i) => ({ id, email: `m${i}@safety.test`, state: "active" as const })));
    await db.insert(schema.profiles).values(ids.map((userId, i) => ({ userId, handle: `safe-${i}-x`, displayName: `Safe ${i}` })));
    await db.insert(schema.moderators).values([{ userId: MOD, scope: "global" }, { userId: MOD2, scope: "global" }, { userId: COMMUNITY_MOD, scope: "design-community" }]);
    await db.insert(schema.follows).values({ followerId: FOLLOWER, followeeId: AUTHOR });
    const [p] = await db.insert(schema.posts).values({ authorId: AUTHOR, body: "Guaranteed visa jobs, pay the fee now" }).returning();
    postId = p!.id;
    await sync(db, index, "post", postId);
    await db.insert(schema.emailOutbox).values({ userId: FOLLOWER, dedupeKey: "about-post", subjectId: postId, subject: "New post", body: "..." });
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("queues a report once per reporter and only for moderators of its scope", async () => {
    for (let i = 0; i < 2; i++) await call("POST", "/v1/reports", REPORTER, { targetKind: "post", targetId: postId, reason: "scam" });
    const q = (await call("GET", "/v1/moderation/queue", MOD)).json();
    expect(q.items).toEqual([expect.objectContaining({ targetId: postId, reports: 1, reasons: ["scam"] })]);
    expect((await call("GET", "/v1/moderation/queue", COMMUNITY_MOD)).json().items).toEqual([]);
    expect((await call("GET", "/v1/moderation/queue", REPORTER)).statusCode).toBe(403);
    expect((await call("POST", "/v1/moderation/decisions", COMMUNITY_MOD, { targetKind: "post", targetId: postId, action: "remove", reason: "scam" })).statusCode).toBe(403);
  });

  it("removes content from feeds, search and queued emails", async () => {
    expect((await call("GET", "/v1/feed?tab=following", FOLLOWER)).json().items).toHaveLength(1);
    actionId = (await call("POST", "/v1/moderation/decisions", MOD, { targetKind: "post", targetId: postId, action: "remove", reason: "Advance-fee scam" })).json().actionId;
    expect((await call("GET", "/v1/feed?tab=following", FOLLOWER)).json().items).toHaveLength(0);
    expect((await app.inject({ url: "/v1/search?q=visa" })).json().items).toEqual([]);
    const [mail] = await db.select().from(schema.emailOutbox);
    expect(mail!.cancelledAt).not.toBeNull();
    expect((await call("GET", "/v1/notifications", AUTHOR)).json().items[0].kind).toBe("moderation");
  });

  it("lets the owner appeal once and needs a different moderator to decide", async () => {
    expect((await call("POST", `/v1/moderation/actions/${actionId}/appeal`, REPORTER, { body: "Not mine but I object" })).statusCode).toBe(404);
    const ap = await call("POST", `/v1/moderation/actions/${actionId}/appeal`, AUTHOR, { body: "This was a real recruitment agency post." });
    expect(ap.statusCode).toBe(201);
    expect((await call("POST", `/v1/moderation/actions/${actionId}/appeal`, AUTHOR, { body: "Appealing a second time." })).statusCode).toBe(409);
    expect((await call("GET", "/v1/moderation/appeals", MOD)).json().items).toEqual([]);
    expect((await call("POST", `/v1/moderation/appeals/${ap.json().id}/decide`, MOD, { outcome: "overturned", reason: "x".repeat(5) })).statusCode).toBe(409);
    expect((await call("GET", "/v1/moderation/appeals", MOD2)).json().items).toHaveLength(1);
    await call("POST", `/v1/moderation/appeals/${ap.json().id}/decide`, MOD2, { outcome: "overturned", reason: "Licensed agency verified" });
    expect((await call("GET", "/v1/feed?tab=following", FOLLOWER)).json().items).toHaveLength(1);
  });

  it("keeps an append-only audit log", async () => {
    const log = (await call("GET", "/v1/moderation/audit", MOD)).json().items.map((a: { action: string }) => a.action);
    expect(log).toEqual(["restore", "remove"]);
    await expect(pool.query("update moderation_actions set reason = 'edited'")).rejects.toThrow(/append-only/);
    await expect(pool.query("delete from moderation_actions")).rejects.toThrow(/append-only/);
  });
});
