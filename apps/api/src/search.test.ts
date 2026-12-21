import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, eq, schema } from "@relay/db";
import { memoryIndex, sync } from "@relay/search";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const PUB = "00000000-0000-4000-8000-0000000000e1";
const PRIV = "00000000-0000-4000-8000-0000000000e2";
const VIEWER = "00000000-0000-4000-8000-0000000000e3";

describe.skipIf(!url)("search", () => {
  const { db, pool } = createDb(url);
  const index = memoryIndex();
  const app = buildApp(db, index);
  const find = async (q: string, who?: string) =>
    (await app.inject({ url: `/v1/search?q=${encodeURIComponent(q)}`, headers: who ? { "x-relay-dev-user": who } : {} })).json().items as { id: string; kind: string }[];

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    await db.insert(schema.users).values([PUB, PRIV, VIEWER].map((id, i) => ({ id, email: `s${i}@example.com`, state: "active" as const })));
    await db.insert(schema.profiles).values([
      { userId: PUB, handle: "amal-said", displayName: "Amal Said", headline: "Quantity surveyor", location: "Sharjah", locationAudience: "connections" },
      { userId: PRIV, handle: "omar-k", displayName: "Omar Khan", headline: "Quantity surveyor", headlineAudience: "only_me" },
    ]);
    await db.insert(schema.blocks).values({ blockerId: PUB, blockedId: VIEWER });
    for (const id of [PUB, PRIV]) await sync(db, index, "person", id);
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("matches only fields that are public to everyone", async () => {
    expect((await find("surveyor")).map((d) => d.id)).toEqual([PUB]);
    expect(await find("sharjah")).toEqual([]);
  });

  it("hides people in a block relationship with the viewer", async () => {
    expect(await find("amal", VIEWER)).toEqual([]);
  });

  it("drops removed posts and closed jobs from the index", async () => {
    const [p] = await db.insert(schema.posts).values({ authorId: PUB, body: "Tendering checklist for fit-out projects" }).returning();
    await sync(db, index, "post", p!.id);
    expect((await find("tendering")).length).toBe(1);
    await db.update(schema.posts).set({ state: "removed" }).where(eq(schema.posts.id, p!.id));
    await sync(db, index, "post", p!.id);
    expect(await find("tendering")).toEqual([]);

    const hdr = { "x-relay-dev-user": PUB };
    await app.inject({ method: "POST", url: "/v1/companies", headers: hdr, payload: { slug: "fitout-co", name: "Fitout Co" } });
    await db.update(schema.companies).set({ verification: "verified" });
    const job = (await app.inject({ method: "POST", url: "/v1/companies/fitout-co/jobs", headers: hdr, payload: {
      title: "Site estimator", description: "Prepare estimates and bills of quantities for interior fit-out tenders.",
      location: "Dubai", workMode: "onsite", payMin: 12000, payMax: 15000, payCurrency: "AED", payPeriod: "month",
    } })).json();
    expect((await find("estimator")).map((d) => d.kind)).toEqual(["job"]);
    await app.inject({ method: "POST", url: `/v1/jobs/${job.id}/close`, headers: hdr });
    expect(await find("estimator")).toEqual([]);
  });
});
