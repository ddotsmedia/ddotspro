import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, eq, schema } from "@relay/db";
import { notify, queueDigest, sendPending, unsubscribeToken } from "@relay/notify";
import { memoryIndex } from "@relay/search";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const EVE = "00000000-0000-4000-8000-0000000000c1";
const FAY = "00000000-0000-4000-8000-0000000000c2";
const GUS = "00000000-0000-4000-8000-0000000000c3";

describe.skipIf(!url)("notifications and digests", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db, memoryIndex());
  const as = (id: string) => ({ "x-relay-dev-user": id });
  const sent: string[] = [];
  const mailer = { send: async (to: string) => { sent.push(to); } };

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    const ids = [EVE, FAY, GUS];
    await db.insert(schema.users).values(ids.map((id, i) => ({ id, email: `t${i}@example.com`, state: "active" as const })));
    await db.insert(schema.profiles).values(ids.map((userId, i) => ({ userId, handle: ["eve-a", "fay-b", "gus-c"][i]!, displayName: `Person ${i}` })));
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("creates one notification for a retried job", async () => {
    const job = { userId: EVE, kind: "connection_request" as const, actorId: FAY, dedupeKey: `connection_request:${FAY}` };
    expect(await notify(db, job)).not.toBeNull();
    expect(await notify(db, job)).toBeNull();
    const res = (await app.inject({ url: "/v1/notifications", headers: as(EVE) })).json();
    expect(res.unread).toBe(1);
    expect(res.items[0].actor.handle).toBe("fay-b");
  });

  it("notifies on a real connection request and nothing from a blocked member", async () => {
    await app.inject({ method: "PUT", url: "/v1/people/fay-b/connection", headers: as(GUS) });
    expect((await app.inject({ url: "/v1/notifications", headers: as(FAY) })).json().unread).toBe(1);
    await db.insert(schema.blocks).values({ blockerId: EVE, blockedId: GUS });
    expect(await notify(db, { userId: EVE, kind: "connection_request", actorId: GUS, dedupeKey: "x" })).toBeNull();
  });

  it("marks notifications read", async () => {
    await app.inject({ method: "POST", url: "/v1/notifications/read", headers: as(EVE), payload: {} });
    expect((await app.inject({ url: "/v1/notifications", headers: as(EVE) })).json().unread).toBe(0);
  });

  it("queues one digest per period and sends it once", async () => {
    expect(await queueDigest(db, FAY)).not.toBeNull();
    expect(await queueDigest(db, FAY)).toBeNull();
    expect(await sendPending(db, mailer)).toEqual({ sent: 1, cancelled: 0 });
    expect(await sendPending(db, mailer)).toEqual({ sent: 0, cancelled: 0 });
    expect(sent).toEqual(["t1@example.com"]);
  });

  it("sends no digest to an unsubscribed member, even one already queued", async () => {
    await notify(db, { userId: GUS, kind: "moderation", dedupeKey: "m1" });
    expect(await queueDigest(db, GUS)).not.toBeNull();
    const bad = await app.inject({ method: "POST", url: `/v1/notifications/unsubscribe?token=${GUS}.forged` });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/v1/notifications/unsubscribe?token=${unsubscribeToken(GUS)}` });
    expect(ok.json()).toEqual({ unsubscribed: true });
    expect(await sendPending(db, mailer)).toEqual({ sent: 0, cancelled: 1 });
    await db.update(schema.notificationSettings).set({ lastDigestAt: new Date(0) }).where(eq(schema.notificationSettings.userId, GUS));
    expect(await queueDigest(db, GUS)).toBeNull();
    expect(sent).toEqual(["t1@example.com"]);
  });
});
