import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { orderedPair } from "@relay/domain";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const OWNER = "00000000-0000-4000-8000-0000000000e1";
const FRIEND = "00000000-0000-4000-8000-0000000000e2";
const STRANGER = "00000000-0000-4000-8000-0000000000e3";
const BLOCKED = "00000000-0000-4000-8000-0000000000e4";

describe.skipIf(!url)("skills, events and saved items", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db);
  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, who: string | null, payload?: object) =>
    app.inject({ method, url: path, headers: who ? { "x-relay-dev-user": who } : {}, ...(payload && { payload }) });
  let handle = "";
  const soon = () => new Date(Date.now() + 86_400_000).toISOString();

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    await db.insert(schema.users).values([OWNER, FRIEND, STRANGER, BLOCKED].map((id, i) => ({ id, name: `Person ${i}`, email: `e${i}@example.com` })));
    const [userLow, userHigh] = orderedPair(OWNER, FRIEND);
    await db.insert(schema.connections).values({ userLow, userHigh, requestedBy: OWNER, state: "accepted" });
    await db.insert(schema.blocks).values({ blockerId: OWNER, blockedId: BLOCKED });
    for (const id of [OWNER, FRIEND, STRANGER, BLOCKED]) await call("GET", "/v1/me", id);
    handle = (await call("GET", "/v1/me", OWNER)).json().profile.handle;
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("lets only connections endorse a skill, once each", async () => {
    const add = await call("POST", "/v1/me/skills", OWNER, { name: "Auditing" });
    expect(add.statusCode).toBe(201);
    expect((await call("POST", "/v1/me/skills", OWNER, { name: "auditing" })).statusCode).toBe(409);
    const skill = add.json().id as string;
    expect((await call("PUT", `/v1/skills/${skill}/endorsement`, OWNER)).statusCode).toBe(403);
    expect((await call("PUT", `/v1/skills/${skill}/endorsement`, STRANGER)).statusCode).toBe(403);
    for (let i = 0; i < 2; i++) expect((await call("PUT", `/v1/skills/${skill}/endorsement`, FRIEND)).statusCode).toBe(200);
    expect((await call("GET", `/v1/profiles/${handle}/skills`, FRIEND)).json()).toEqual([
      { id: skill, name: "Auditing", endorsements: 1, endorsedByMe: true },
    ]);
    expect((await call("GET", `/v1/profiles/${handle}/skills`, BLOCKED)).statusCode).toBe(404);
  });

  it("shows each experience entry only to its audience", async () => {
    const entry = { kind: "work", title: "Auditor", organization: "Hidden Ledger", startMonth: "2020-01", audience: "connections" };
    expect((await call("POST", "/v1/me/experience", null, entry)).statusCode).toBe(401);
    expect((await call("POST", "/v1/me/experience", OWNER, { ...entry, startMonth: "2020-13" })).statusCode).toBe(400);
    expect((await call("POST", "/v1/me/experience", OWNER, { ...entry, endMonth: "2019-12" })).json()).toEqual({ error: "ends_before_start" });
    const id = (await call("POST", "/v1/me/experience", OWNER, entry)).json().id as string;
    const seen = async (who: string | null) => (await call("GET", `/v1/profiles/${handle}/experience`, who)).json();
    expect(await seen(OWNER)).toMatchObject([{ id, endMonth: null, audience: "connections" }]);
    expect(await seen(FRIEND)).toMatchObject([{ id, audience: null }]);
    expect(await seen(STRANGER)).toEqual([]);
    expect(await seen(null)).toEqual([]);
    expect((await call("GET", `/v1/profiles/${handle}/experience`, BLOCKED)).statusCode).toBe(404);
    const search = async () => (await call("GET", "/v1/search?q=hidden+ledger", null)).json().items;
    expect(await search()).toEqual([]);

    expect((await call("PUT", `/v1/me/experience/${id}`, FRIEND, entry)).statusCode).toBe(404);
    expect((await call("PUT", `/v1/me/experience/${id}`, OWNER, { ...entry, audience: "everyone", endMonth: "2021-01" })).statusCode).toBe(200);
    expect(await seen(null)).toMatchObject([{ id, endMonth: "2021-01" }]);
    expect(await search()).toHaveLength(1);
    expect((await call("DELETE", `/v1/me/experience/${id}`, OWNER)).statusCode).toBe(200);
    expect(await search()).toEqual([]);
  });

  it("shows recruiter-only fields to people who hire for a verified company", async () => {
    await call("PATCH", "/v1/me/profile", OWNER, { openToWork: true });
    const seen = async () => (await call("GET", `/v1/profiles/${handle}`, STRANGER)).json().openToWork;
    const [company] = await db.insert(schema.companies).values({ slug: "hiring-co", name: "Hiring Co" }).returning();
    await db.insert(schema.companyStaff).values({ companyId: company!.id, userId: STRANGER, role: "recruiter" });
    expect(await seen()).toBeNull();
    await db.update(schema.companies).set({ verification: "verified" });
    expect(await seen()).toBe(true);
    await db.update(schema.companyStaff).set({ role: "editor" });
    expect(await seen()).toBeNull();
  });

  it("suggests people who share a network first, never those blocked, followed or connected", async () => {
    const [network] = await db.select().from(schema.communities).limit(1);
    await db.insert(schema.communityMembers).values([FRIEND, STRANGER].map((userId) => ({ communityId: network!.id, userId })));
    const names = async (who: string) =>
      (await call("GET", "/v1/network/suggestions", who)).json().items.map((p: { name: string; sharedNetworks: number }) => [p.name, p.sharedNetworks]);
    expect(await names(OWNER)).toEqual([["Person 2", 0]]);
    expect((await names(FRIEND))[0]).toEqual(["Person 2", 1]);
    const other = (await call("GET", "/v1/me", STRANGER)).json().profile.handle;
    await call("PUT", `/v1/profiles/${other}/follow`, OWNER);
    expect(await names(OWNER)).toEqual([]);
    expect((await call("GET", "/v1/network/suggestions", null)).statusCode).toBe(401);
  });

  it("hides an online event's link until you say you are going", async () => {
    const body = { title: "Tax update", about: "What changed this year", startsAt: soon(), online: true, place: "https://meet.example.com/x" };
    expect((await call("POST", "/v1/events", OWNER, { ...body, place: "http://meet.example.com/x" })).statusCode).toBe(400);
    expect((await call("POST", "/v1/events", OWNER, { ...body, startsAt: "2020-01-01T00:00:00Z" })).statusCode).toBe(400);
    const id = (await call("POST", "/v1/events", OWNER, body)).json().id as string;
    expect((await call("GET", `/v1/events/${id}`, STRANGER)).json()).toMatchObject({ place: null, going: 1, isGoing: false });
    expect((await call("PUT", `/v1/events/${id}/rsvp`, STRANGER)).statusCode).toBe(200);
    expect((await call("GET", `/v1/events/${id}`, STRANGER)).json()).toMatchObject({ place: body.place, going: 2, isGoing: true });
    expect((await call("GET", "/v1/events", null)).json().map((e: { id: string }) => e.id)).toContain(id);
    expect((await call("GET", `/v1/events/${id}`, BLOCKED)).statusCode).toBe(404);
    expect((await call("DELETE", `/v1/events/${id}/rsvp`, OWNER)).statusCode).toBe(409);
    expect((await call("POST", `/v1/events/${id}/cancel`, STRANGER)).statusCode).toBe(404);
    expect((await call("POST", `/v1/events/${id}/cancel`, OWNER)).statusCode).toBe(200);
    expect((await call("PUT", `/v1/events/${id}/rsvp`, FRIEND)).statusCode).toBe(409);
    expect((await call("GET", "/v1/events", null)).json().map((e: { id: string }) => e.id)).not.toContain(id);
    expect((await call("GET", "/v1/events?scope=mine", STRANGER)).json().map((e: { id: string }) => e.id)).toContain(id);
  });

  it("keeps saved items private and drops ones that become hidden", async () => {
    const post = (await call("POST", "/v1/posts", FRIEND, { kind: "post", body: "Worth keeping" })).json().id as string;
    expect((await call("PUT", `/v1/saves/post/${post}`, null)).statusCode).toBe(401);
    for (let i = 0; i < 2; i++) expect((await call("PUT", `/v1/saves/post/${post}`, STRANGER)).statusCode).toBe(200);
    expect((await call("PUT", `/v1/saves/job/${post}`, STRANGER)).statusCode).toBe(404);
    expect((await call("GET", "/v1/me/saves", STRANGER)).json()).toMatchObject([{ kind: "post", id: post, title: "Worth keeping" }]);
    expect((await call("GET", "/v1/me/saves", OWNER)).json()).toEqual([]);
    await db.insert(schema.blocks).values({ blockerId: FRIEND, blockedId: STRANGER });
    expect((await call("GET", "/v1/me/saves", STRANGER)).json()).toEqual([]);
  });
});
