import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const ASKER = "00000000-0000-4000-8000-0000000000c1";
const HELPER = "00000000-0000-4000-8000-0000000000c2";
const OTHER = "00000000-0000-4000-8000-0000000000c3";
const BLOCKED = "00000000-0000-4000-8000-0000000000c4";

describe.skipIf(!url)("communities and answers", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db);
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, who: string | null, payload?: object) =>
    app.inject({ method, url: path, headers: who ? { "x-relay-dev-user": who } : {}, ...(payload && { payload }) });
  const ask = async (extra: object = {}) =>
    (await call("POST", "/v1/posts", ASKER, { kind: "question", title: "How?", body: "How do I do it?", ...extra })).json().id as string;
  const answer = async (post: string, who: string, id = randomUUID()) => {
    expect((await call("POST", `/v1/posts/${post}/replies`, who, { id, body: "Like this" })).statusCode).toBe(201);
    return id;
  };

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    await db.insert(schema.users).values([ASKER, HELPER, OTHER, BLOCKED].map((id, i) => ({ id, name: `Person ${i}`, email: `c${i}@example.com` })));
    await db.insert(schema.blocks).values({ blockerId: ASKER, blockedId: BLOCKED });
    for (const id of [ASKER, HELPER, OTHER, BLOCKED]) await call("GET", "/v1/me", id);
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("counts a member once, however often they join", async () => {
    for (let i = 0; i < 2; i++) expect((await call("PUT", "/v1/communities/accounting/membership", ASKER)).statusCode).toBe(200);
    expect((await call("GET", "/v1/communities/accounting", ASKER)).json()).toMatchObject({ members: 1, isMember: true });
    expect((await call("GET", "/v1/communities/accounting", null)).json()).toMatchObject({ members: 1, isMember: false });
    expect((await call("PUT", "/v1/communities/accounting/membership", null)).statusCode).toBe(401);
    expect((await call("GET", "/v1/communities/no-such-place", null)).statusCode).toBe(404);
  });

  it("lets only members post in a community, and hides members-only posts from guests", async () => {
    const refused = await call("POST", "/v1/posts", HELPER, { body: "Hi", community: "accounting" });
    expect(refused.json().error).toBe("join_first");
    const open = await ask({ community: "accounting" });
    const closed = await ask({ community: "accounting", audience: "members" });
    const ids = async (who: string | null) =>
      (await call("GET", "/v1/communities/accounting/posts", who)).json().items.map((p: { id: string }) => p.id);
    expect(await ids(null)).toEqual([open]);
    expect(await ids(HELPER)).toEqual([closed, open]);
    expect(await ids(BLOCKED)).toEqual([]);
  });

  it("stores a repeated reply once and reads replies in order", async () => {
    const post = await ask();
    const first = await answer(post, HELPER);
    await answer(post, HELPER, first);
    const second = await answer(post, OTHER);
    expect((await call("GET", `/v1/posts/${post}`, null)).json().replyCount).toBe(2);
    const page = (await call("GET", `/v1/posts/${post}/replies?limit=1`, null)).json();
    expect(page.items[0].id).toBe(first);
    const next = (await call("GET", `/v1/posts/${post}/replies?limit=1&cursor=${page.nextCursor}`, null)).json();
    expect(next).toMatchObject({ items: [{ id: second }], nextCursor: null });
    // Nobody can take over an id that belongs to someone else's reply.
    expect((await call("POST", `/v1/posts/${post}/replies`, OTHER, { id: first, body: "Mine now" })).statusCode).toBe(409);
  });

  it("keeps blocked people and hidden posts out of replies", async () => {
    const open = await ask();
    expect((await call("POST", `/v1/posts/${open}/replies`, BLOCKED, { id: randomUUID(), body: "x" })).statusCode).toBe(404);
    const closed = await ask({ audience: "members" });
    expect((await call("GET", `/v1/posts/${closed}/replies`, null)).statusCode).toBe(404);
    expect((await call("POST", `/v1/posts/${closed}/replies`, null, { id: randomUUID(), body: "x" })).statusCode).toBe(401);
  });

  it("lets only the asker select another member's answer to that question", async () => {
    const [post, elsewhere] = [await ask(), await ask()];
    const [good, own, foreign] = [await answer(post, HELPER), await answer(post, ASKER), await answer(elsewhere, HELPER)];
    const select = async (who: string, replyId: string | null) => (await call("PUT", `/v1/posts/${post}/answer`, who, { replyId })).statusCode;
    expect(await select(HELPER, good)).toBe(404);
    expect(await select(ASKER, own)).toBe(404);
    expect(await select(ASKER, foreign)).toBe(404);
    expect(await select(ASKER, good)).toBe(200);
    expect((await call("GET", `/v1/posts/${post}`, null)).json().hasAnswer).toBe(true);
    // Removing the answer clears the label.
    expect((await call("DELETE", `/v1/replies/${good}`, OTHER)).statusCode).toBe(404);
    expect((await call("DELETE", `/v1/replies/${good}`, HELPER)).statusCode).toBe(200);
    expect((await call("GET", `/v1/posts/${post}`, null)).json()).toMatchObject({ hasAnswer: false, replyCount: 1 });
    expect(await select(ASKER, good)).toBe(404);
  });

  it("counts one helpful mark per member", async () => {
    const post = await ask();
    for (const who of [HELPER, HELPER, OTHER]) await call("PUT", `/v1/posts/${post}/helpful`, who);
    expect((await call("GET", `/v1/posts/${post}`, HELPER)).json()).toMatchObject({ helpfulCount: 2, isHelpful: true });
    expect((await call("DELETE", `/v1/posts/${post}/helpful`, HELPER)).json()).toMatchObject({ helpfulCount: 1, isHelpful: false });
    expect((await call("PUT", `/v1/posts/${post}/helpful`, BLOCKED)).statusCode).toBe(404);
  });

  it("tells people about replies and selected answers, once each", async () => {
    const post = await ask();
    const id = await answer(post, HELPER);
    await answer(post, HELPER, id);
    await answer(post, ASKER);
    for (let i = 0; i < 2; i++) await call("PUT", `/v1/posts/${post}/answer`, ASKER, { replyId: id });
    const about = async (who: string) => (await call("GET", "/v1/notifications", who)).json().items
      .filter((n: { subjectId: string }) => n.subjectId === post).map((n: { kind: string }) => n.kind);
    expect(await about(ASKER)).toEqual(["reply"]);
    expect(await about(HELPER)).toEqual(["answer_selected"]);
  });

  it("shows a member where they stand with others, and lists only their own blocks", async () => {
    const handle = async (who: string) => (await call("GET", "/v1/me", who)).json().profile.handle as string;
    const [asker, helper] = [await handle(ASKER), await handle(HELPER)];
    await call("PUT", `/v1/people/${helper}/connection`, ASKER);
    const stand = async (who: string, other: string) => (await call("GET", `/v1/people/${other}/relationship`, who)).json();
    expect(await stand(ASKER, helper)).toEqual({ connection: "pending_outgoing", isMuted: false });
    expect(await stand(HELPER, asker)).toEqual({ connection: "pending_incoming", isMuted: false });
    await call("PUT", `/v1/people/${asker}/connection`, HELPER);
    expect((await call("GET", "/v1/network/connections", ASKER)).json().items).toMatchObject([{ handle: helper }]);
    expect((await call("GET", "/v1/me/blocks", ASKER)).json().items).toHaveLength(1);
    expect((await call("GET", "/v1/me/blocks", BLOCKED)).json().items).toEqual([]);
    expect((await call("GET", `/v1/people/${asker}/relationship`, BLOCKED)).statusCode).toBe(404);
    // Muted people leave the lists of posts, and nothing else changes.
    await ask({ community: "accounting" });
    const seen = async () => (await call("GET", "/v1/communities/accounting/posts", OTHER)).json().items.length;
    expect(await seen()).toBeGreaterThan(0);
    await call("PUT", `/v1/people/${asker}/mute`, OTHER);
    expect(await seen()).toBe(0);
  });

  it("shows listings in review to the company's staff only", async () => {
    await call("POST", "/v1/companies", ASKER, { slug: "page-test", name: "Page Test" });
    await call("POST", "/v1/companies/page-test/jobs", ASKER, {
      title: "Accountant", description: "Close the books every month and explain them.", location: "Dubai",
      workMode: "hybrid", payMin: 1000, payMax: 2000, payCurrency: "AED", payPeriod: "month",
    });
    expect((await call("GET", "/v1/companies/page-test/jobs", HELPER)).json().items).toEqual([]);
    expect((await call("GET", "/v1/companies/page-test/jobs", ASKER)).json().items).toMatchObject([{ state: "in_review" }]);
    expect((await call("GET", "/v1/me/companies", ASKER)).json()).toMatchObject([{ slug: "page-test", canPostJobs: true }]);
    expect((await call("GET", "/v1/me/companies", HELPER)).json()).toEqual([]);
  });
});
