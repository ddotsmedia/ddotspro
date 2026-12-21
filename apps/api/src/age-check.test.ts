import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, eq, schema } from "@relay/db";
import { memoryIndex } from "@relay/search";
import { sandboxProvider } from "./age-check.js";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const [ADA, BO, MOD] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000009${n}`) as [string, string, string];

describe.skipIf(!url)("age check", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db, memoryIndex());
  const sandbox = sandboxProvider();
  const call = (method: "GET" | "POST", path: string, who: string, payload?: object) =>
    app.inject({ method, url: path, headers: { "x-relay-dev-user": who }, ...(payload ? { payload } : {}) });
  const webhook = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return app.inject({ method: "POST", url: "/v1/age-check/webhook/sandbox", headers: { "content-type": "application/json", "x-signature": signature ?? sandbox.sign(raw) }, payload: raw });
  };
  const refOf = async (userId: string) => (await db.select().from(schema.ageChecks).where(eq(schema.ageChecks.userId, userId)))[0]!.providerRef;

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    await db.insert(schema.users).values([ADA, BO, MOD].map((id, i) => ({ id, email: `a${i}@age.test`, state: "active" as const })));
    await db.insert(schema.moderators).values({ userId: MOD, scope: "global" });
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("stores a pending check and then an approval, without any identity evidence", async () => {
    expect((await call("POST", "/v1/age-check", ADA)).statusCode).toBe(201);
    expect((await call("GET", "/v1/age-check", ADA)).json().state).toBe("pending");
    expect((await webhook({ ref: await refOf(ADA), result: "approved", over_minimum_age: true }, "forged")).statusCode).toBe(401);
    const res = await webhook({ ref: await refOf(ADA), result: "approved", over_minimum_age: true, document_image: "BASE64-PASSPORT", date_of_birth: "2001-02-03", full_name: "Ada Q" });
    expect(res.statusCode).toBe(204);
    expect((await call("GET", "/v1/age-check", ADA)).json().state).toBe("approved");
    const { rows } = await pool.query("select row_to_json(a)::text as j from age_checks a");
    expect(rows.map((r: { j: string }) => r.j).join()).not.toMatch(/PASSPORT|2001-02-03|Ada Q/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, ADA));
    expect(u!.ageCheckedAt).not.toBeNull();
  });

  it("records a rejection and an appeal decided by a moderator", async () => {
    await call("POST", "/v1/age-check", BO);
    await webhook({ ref: await refOf(BO), result: "approved", over_minimum_age: false, reason: "below_minimum_age" });
    expect((await call("GET", "/v1/age-check", BO)).json()).toMatchObject({ state: "rejected", reasonCode: "below_minimum_age" });
    const appealed = await call("POST", "/v1/age-check/appeal", BO, { text: "The document photo was misread, please recheck." });
    expect(appealed.json().state).toBe("appealed");
    const id = appealed.json().id;
    expect((await call("POST", `/v1/age-check/${id}/appeal-decision`, ADA, { outcome: "approved" })).statusCode).toBe(403);
    expect((await call("POST", `/v1/age-check/${id}/appeal-decision`, MOD, { outcome: "approved" })).json().state).toBe("approved");
  });
});
