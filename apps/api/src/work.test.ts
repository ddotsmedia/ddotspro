import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const OWNER = "00000000-0000-4000-8000-0000000000f1";
const RECRUITER = "00000000-0000-4000-8000-0000000000f2";
const SEEKER = "00000000-0000-4000-8000-0000000000f3";
const R2 = "00000000-0000-4000-8000-0000000000f4";
const R3 = "00000000-0000-4000-8000-0000000000f5";

const job = {
  title: "Senior payroll analyst", description: "Own monthly payroll for 400 staff across three countries, with audits.",
  location: "Dubai", workMode: "hybrid", payMin: 18000, payMax: 24000, payCurrency: "AED", payPeriod: "month",
};

describe.skipIf(!url)("companies and jobs", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db);
  const as = (id: string) => ({ "x-relay-dev-user": id });
  const post = (path: string, who: string | null, payload?: object) =>
    app.inject({ method: "POST", url: path, headers: who ? as(who) : {}, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    await db.insert(schema.users).values([OWNER, RECRUITER, SEEKER, R2, R3].map((id, i) => ({ id, email: `w${i}@example.com`, state: "active" as const })));
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("lets a member create a company and makes them its owner", async () => {
    expect((await post("/v1/companies", null, { slug: "gulf-ledger", name: "Gulf Ledger" })).statusCode).toBe(401);
    const res = await post("/v1/companies", OWNER, { slug: "gulf-ledger", name: "Gulf Ledger" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ verified: false, openJobs: 0 });
    expect((await post("/v1/companies", SEEKER, { slug: "gulf-ledger", name: "Copy" })).statusCode).toBe(409);
  });

  it("refuses a listing without valid pay", async () => {
    expect((await post("/v1/companies/gulf-ledger/jobs", OWNER, { ...job, payMin: 30000 })).statusCode).toBe(400);
  });

  it("holds the first listing for review, then publishes the next ones directly", async () => {
    const first = await post("/v1/companies/gulf-ledger/jobs", OWNER, job);
    expect(first.json().state).toBe("in_review");
    expect((await app.inject({ url: `/v1/jobs/${first.json().id}`, headers: as(SEEKER) })).statusCode).toBe(404);
    await db.update(schema.jobs).set({ state: "open", publishedAt: new Date() });
    const second = await post("/v1/companies/gulf-ledger/jobs", OWNER, { ...job, title: "Payroll lead" });
    expect(second.json().state).toBe("open");
    expect((await app.inject({ url: "/v1/jobs?limit=1" })).json().nextCursor).not.toBeNull();
    const count = async (query: string) => (await app.inject({ url: `/v1/jobs?${query}` })).json().items.length;
    const all = await count("");
    expect(all).toBeGreaterThan(1);
    expect(await count("q=PAYROLL+gulf&location=dub&mode=hybrid")).toBe(all);
    for (const miss of ["q=payroll+nurse", "location=paris", "mode=remote", "q=%25", "q=_"]) expect(await count(miss)).toBe(0);
  });

  it("cuts a removed staff member off on their next request", async () => {
    expect((await post("/v1/companies/gulf-ledger/staff", OWNER, { userId: RECRUITER, role: "recruiter" })).statusCode).toBe(204);
    expect((await post("/v1/companies/gulf-ledger/jobs", RECRUITER, job)).statusCode).toBe(201);
    const del = await app.inject({ method: "DELETE", url: `/v1/companies/gulf-ledger/staff/${RECRUITER}`, headers: as(OWNER) });
    expect(del.statusCode).toBe(204);
    expect((await post("/v1/companies/gulf-ledger/jobs", RECRUITER, job)).statusCode).toBe(403);
    const last = await app.inject({ method: "DELETE", url: `/v1/companies/gulf-ledger/staff/${OWNER}`, headers: as(OWNER) });
    expect(last.statusCode).toBe(409);
  });

  it("refuses applications to a closed job on the server", async () => {
    const id = (await post("/v1/companies/gulf-ledger/jobs", OWNER, job)).json().id;
    expect((await post(`/v1/jobs/${id}/applications`, SEEKER, {})).statusCode).toBe(201);
    expect((await post(`/v1/jobs/${id}/applications`, SEEKER, {})).json().error).toBe("already_applied");
    expect((await post(`/v1/jobs/${id}/close`, SEEKER)).statusCode).toBe(403);
    expect((await post(`/v1/jobs/${id}/close`, OWNER)).json().state).toBe("closed");
    const late = await post(`/v1/jobs/${id}/applications`, R2, {});
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toBe("job_not_open");
  });

  it("pulls a job back into review after three scam reports", async () => {
    const id = (await post("/v1/companies/gulf-ledger/jobs", OWNER, job)).json().id;
    for (const who of [SEEKER, SEEKER, R2]) await post(`/v1/jobs/${id}/reports`, who, { reason: "scam" });
    expect((await app.inject({ url: `/v1/jobs/${id}` })).statusCode).toBe(200);
    await post(`/v1/jobs/${id}/reports`, R3, { reason: "asks_for_payment" });
    expect((await app.inject({ url: `/v1/jobs/${id}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/jobs/${id}`, headers: as(OWNER) })).json().state).toBe("in_review");
  });
});
