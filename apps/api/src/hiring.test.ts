import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { memoryIndex } from "@relay/search";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const [OWNER, REVIEWER, RECRUITER2, OTHER_EMPLOYER, CANDIDATE] = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-0000000000b${n}`) as [string, string, string, string, string];
const job = {
  title: "Brand designer", description: "Lead brand identity work for regional retail clients across the Gulf.",
  location: "Abu Dhabi", workMode: "hybrid", payMin: 15000, payMax: 20000, payCurrency: "AED", payPeriod: "month",
};

describe.skipIf(!url)("hiring suite and work samples", () => {
  const { db, pool } = createDb(url);
  const stored = new Map<string, Buffer>();
  const app = buildApp(db, memoryIndex(), { put: async (key, body) => void stored.set(key, body), get: async (key) => stored.get(key)! });
  const pdf = (text: string) => Buffer.from(`%PDF-${text}`);
  const upload = (path: string, who: string, payload: Buffer) =>
    app.inject({ method: "POST", url: path, headers: { "x-relay-dev-user": who, "content-type": "application/pdf" }, payload });
  const call = (method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", path: string, who: string, payload?: object) =>
    app.inject({ method, url: path, headers: { "x-relay-dev-user": who }, ...(payload ? { payload } : {}) });
  let jobA = "", jobB = "", jobOther = "", appId = "", sampleId = "", shareId = "";

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    const ids = [OWNER, REVIEWER, RECRUITER2, OTHER_EMPLOYER, CANDIDATE];
    await db.insert(schema.users).values(ids.map((id, i) => ({ id, email: `h${i}@example.com`, state: "active" as const })));
    await db.insert(schema.profiles).values(ids.map((userId, i) => ({ userId, handle: `hire-${i}-x`, displayName: `Hire ${i}` })));
    await call("POST", "/v1/companies", OWNER, { slug: "studio-one", name: "Studio One" });
    await call("POST", "/v1/companies", OTHER_EMPLOYER, { slug: "studio-two", name: "Studio Two" });
    await db.update(schema.companies).set({ verification: "verified" });
    for (const [u, role] of [[REVIEWER, "editor"], [RECRUITER2, "recruiter"]] as const) await call("POST", "/v1/companies/studio-one/staff", OWNER, { userId: u, role });
    jobA = (await call("POST", "/v1/companies/studio-one/jobs", OWNER, job)).json().id;
    jobB = (await call("POST", "/v1/companies/studio-one/jobs", OWNER, { ...job, title: "Motion designer" })).json().id;
    jobOther = (await call("POST", "/v1/companies/studio-two/jobs", OTHER_EMPLOYER, job)).json().id;
    expect((await call("PUT", `/v1/jobs/${jobA}/reviewers/${REVIEWER}`, OWNER)).statusCode).toBe(204);
    expect((await call("PUT", `/v1/jobs/${jobB}/reviewers/${RECRUITER2}`, OWNER)).statusCode).toBe(204);
    appId = (await call("POST", `/v1/jobs/${jobA}/applications`, CANDIDATE, { note: "Portfolio attached" })).json().id;
    await call("POST", `/v1/jobs/${jobOther}/applications`, CANDIDATE, {});
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("shows candidates only released stages and never employer notes", async () => {
    expect((await call("GET", `/v1/jobs/${jobA}/applications`, REVIEWER)).json().items).toHaveLength(1);
    expect((await call("GET", `/v1/jobs/${jobA}/applications`, CANDIDATE)).statusCode).toBe(403);
    await call("POST", `/v1/applications/${appId}/notes`, REVIEWER, { body: "Strong typography, weak motion" });
    expect((await call("PATCH", `/v1/applications/${appId}`, REVIEWER, { stage: "interview" })).statusCode).toBe(403);
    await call("PATCH", `/v1/applications/${appId}`, OWNER, { stage: "interview" });
    const mine = await call("GET", "/v1/me/applications", CANDIDATE);
    expect(mine.json().items.find((i: { id: string }) => i.id === appId).stage).toBe("applied");
    expect(JSON.stringify(mine.json())).not.toContain("typography");
    expect((await call("GET", `/v1/applications/${appId}/notes`, CANDIDATE)).statusCode).toBe(404);
    await call("PATCH", `/v1/applications/${appId}`, OWNER, { release: true });
    expect((await call("GET", "/v1/me/applications", CANDIDATE)).json().items.find((i: { id: string }) => i.id === appId).stage).toBe("interview");
  });

  it("shares one version with one job's reviewers and denies everyone else", async () => {
    sampleId = (await call("POST", "/v1/work-samples", CANDIDATE, { title: "Retail rebrand" })).json().id;
    const v1 = (await upload(`/v1/work-samples/${sampleId}/versions`, CANDIDATE, pdf("one"))).json();
    await upload(`/v1/work-samples/${sampleId}/versions`, CANDIDATE, pdf("two"));
    expect((await call("POST", `/v1/work-samples/versions/${v1.id}/shares`, CANDIDATE, { jobId: jobB })).json().error).toBe("apply_first");
    shareId = (await call("POST", `/v1/work-samples/versions/${v1.id}/shares`, CANDIDATE, { jobId: jobA, days: 7 })).json().id;
    // A file that is not what it says, or another member's sample, is refused.
    expect((await upload(`/v1/work-samples/${sampleId}/versions`, CANDIDATE, Buffer.from("<script>"))).json().error).toBe("file_type");
    expect((await upload(`/v1/work-samples/${sampleId}/versions`, REVIEWER, pdf("x"))).statusCode).toBe(404);
    const queue = (await call("GET", `/v1/jobs/${jobA}/applications`, REVIEWER)).json();
    expect(queue.items[0].samples).toEqual([{ shareId, title: "Retail rebrand", version: 1 }]);
    expect((await call("GET", `/v1/jobs/${jobA}/applications`, OWNER)).json().items[0].samples).toEqual([]);
    const seen = await call("GET", `/v1/shared-samples/${shareId}/file`, REVIEWER);
    expect(seen.body).toBe("%PDF-one");
    expect(seen.headers["content-disposition"]).toContain("attachment");
    expect((await call("GET", `/v1/work-samples/versions/${v1.id}/file`, OWNER)).statusCode).toBe(404);
    // Second recruiter (same employer), reviewer of a second vacancy, and a second employer.
    expect((await call("GET", `/v1/shared-samples/${shareId}/file`, RECRUITER2)).statusCode).toBe(404);
    expect((await call("GET", `/v1/shared-samples/${shareId}/file`, OWNER)).statusCode).toBe(404);
    expect((await call("GET", `/v1/shared-samples/${shareId}/file`, OTHER_EMPLOYER)).statusCode).toBe(404);
  });

  it("logs every open and stops access on revoke", async () => {
    const log = (await call("GET", `/v1/work-samples/${sampleId}/log`, CANDIDATE)).json();
    expect(log.shares[0]).toMatchObject({ version: 1, state: "live", opens: [{ by: "Hire 1" }] });
    expect((await call("DELETE", `/v1/work-samples/shares/${shareId}`, CANDIDATE)).statusCode).toBe(204);
    expect((await call("GET", `/v1/shared-samples/${shareId}/file`, REVIEWER)).statusCode).toBe(404);
    expect((await call("GET", `/v1/work-samples/${sampleId}/log`, CANDIDATE)).json().shares[0].state).toBe("revoked");
  });

  it("adds staff by profile address, and keeps the last owner", async () => {
    const add = (payload: object) => call("POST", "/v1/companies/studio-two/staff", OTHER_EMPLOYER, payload);
    expect((await add({ handle: "hire-1-x", role: "editor" })).statusCode).toBe(204);
    expect((await add({ handle: "nobody-here", role: "editor" })).json().error).toBe("no_such_person");
    expect((await add({ userId: OTHER_EMPLOYER, role: "editor" })).json().error).toBe("last_owner");
    expect((await call("GET", "/v1/companies/studio-two/staff", REVIEWER)).json().items).toHaveLength(2);
    expect((await call("GET", "/v1/companies/studio-two/staff", CANDIDATE)).statusCode).toBe(404);
  });

  it("removes a reviewer's access when they leave the job", async () => {
    await call("DELETE", `/v1/jobs/${jobA}/reviewers/${REVIEWER}`, OWNER);
    expect((await call("GET", `/v1/jobs/${jobA}/applications`, REVIEWER)).statusCode).toBe(403);
  });
});
