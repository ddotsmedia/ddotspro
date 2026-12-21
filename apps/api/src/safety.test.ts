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

  it("shows the owner the decision, and the moderator the content", async () => {
    const mine = (await call("GET", "/v1/me/decisions", AUTHOR)).json().items;
    expect(mine.map((d: { action: string }) => d.action)).toEqual(["restore", "remove"]);
    expect(mine[1]).toMatchObject({ reason: "Advance-fee scam", canAppeal: false, appeal: "overturned", text: expect.stringContaining("visa") });
    expect((await call("GET", "/v1/me/decisions", REPORTER)).json().items).toEqual([]);
  });

  it("keeps an append-only audit log", async () => {
    const log = (await call("GET", "/v1/moderation/audit", MOD)).json().items.map((a: { action: string }) => a.action);
    expect(log).toEqual(["restore", "remove"]);
    await expect(pool.query("update moderation_actions set reason = 'edited'")).rejects.toThrow(/append-only/);
    await expect(pool.query("delete from moderation_actions")).rejects.toThrow(/append-only/);
  });

  it("sends reports about a community post to that community's moderators", async () => {
    const [c] = await db.select().from(schema.communities).limit(1);
    const [p] = await db.insert(schema.posts).values({ authorId: AUTHOR, body: "Off topic", communityId: c!.id }).returning();
    const [x] = await db.insert(schema.replies).values({ postId: p!.id, authorId: AUTHOR, body: "Rude" }).returning();
    await db.update(schema.posts).set({ replyCount: 1, selectedReplyId: x!.id });
    await db.insert(schema.moderators).values({ userId: COMMUNITY_MOD, scope: c!.id });
    await call("POST", "/v1/reports", REPORTER, { targetKind: "reply", targetId: x!.id, reason: "harassment" });
    expect((await call("GET", "/v1/moderation/queue", COMMUNITY_MOD)).json().items).toMatchObject([{ targetId: x!.id, text: "Rude", url: `/posts/${p!.id}` }]);
    await call("POST", "/v1/moderation/decisions", COMMUNITY_MOD, { targetKind: "reply", targetId: x!.id, action: "remove", reason: "Rude" });
    expect((await call("GET", `/v1/posts/${p!.id}`, FOLLOWER)).json()).toMatchObject({ replyCount: 0, hasAnswer: false });
  });

  it("opens a waiting job and verifies a company, but not a moderator's own", async () => {
    await call("POST", "/v1/companies", AUTHOR, { slug: "review-me", name: "Review Me" });
    const job = (await call("POST", "/v1/companies/review-me/jobs", AUTHOR, {
      title: "Accountant", description: "Close the books every month and explain them.", location: "Dubai",
      workMode: "hybrid", payMin: 1000, payMax: 2000, payCurrency: "AED", payPeriod: "month",
    })).json();
    await call("POST", "/v1/companies/review-me/verification", AUTHOR, { domain: "example.com" });
    const todo = (await call("GET", "/v1/moderation/reviews", MOD)).json();
    expect(todo).toMatchObject({ jobs: [{ id: job.id }], companies: [{ slug: "review-me", domain: "example.com" }] });
    expect((await call("GET", "/v1/moderation/reviews", COMMUNITY_MOD)).statusCode).toBe(403);
    const decide = (who: string, targetKind: string, targetId: string) => call("POST", "/v1/moderation/reviews", who, { targetKind, targetId, approve: true, reason: "Checked" });
    expect((await decide(MOD, "job", job.id)).statusCode).toBe(201);
    expect((await decide(MOD, "job", job.id)).json().error).toBe("already_decided");
    expect((await call("GET", "/v1/jobs", REPORTER)).json().items).toMatchObject([{ id: job.id }]);
    await call("POST", "/v1/companies/review-me/staff", AUTHOR, { userId: MOD2, role: "editor" });
    expect((await decide(MOD2, "company", todo.companies[0].id)).json().error).toBe("needs_different_moderator");
    expect((await decide(MOD, "company", todo.companies[0].id)).statusCode).toBe(201);
    expect((await call("GET", "/v1/companies/review-me", REPORTER)).json().verified).toBe(true);
  });

  it("hides a suspended member and lets them only read and appeal", async () => {
    await call("POST", "/v1/reports", REPORTER, { targetKind: "profile", targetId: AUTHOR, reason: "impersonation" });
    const { actionId: suspension } = (await call("POST", "/v1/moderation/decisions", MOD, { targetKind: "profile", targetId: AUTHOR, action: "remove", reason: "Not who they say" })).json();
    expect((await call("GET", "/v1/profiles/safe-0-x", REPORTER)).statusCode).toBe(404);
    expect((await call("GET", `/v1/posts/${postId}`, FOLLOWER)).statusCode).toBe(404);
    expect((await call("GET", "/v1/feed?tab=following", FOLLOWER)).json().items).toEqual([]);
    expect((await call("POST", "/v1/posts", AUTHOR, { body: "Still here" })).json().error).toBe("account_suspended");
    expect((await call("GET", "/v1/me/decisions", AUTHOR)).json().items[0]).toMatchObject({ id: suspension, canAppeal: true });
    expect((await call("POST", `/v1/moderation/actions/${suspension}/appeal`, AUTHOR, { body: "This really is me, I can show it." })).statusCode).toBe(201);
  });
});
