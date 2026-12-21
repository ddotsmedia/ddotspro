import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema } from "@relay/db";
import { memoryIndex } from "@relay/search";
import { buildApp } from "./app.js";

const url = process.env.DATABASE_URL;
const ANA = "00000000-0000-4000-8000-0000000000d1";
const BEN = "00000000-0000-4000-8000-0000000000d2";
const CAL = "00000000-0000-4000-8000-0000000000d3";
const DIA = "00000000-0000-4000-8000-0000000000d4";

describe.skipIf(!url)("connections, blocks and messages", () => {
  const { db, pool } = createDb(url);
  const app = buildApp(db, memoryIndex());
  const as = (id: string) => ({ "x-relay-dev-user": id });
  const call = (method: "GET" | "PUT" | "DELETE" | "POST", path: string, who: string, payload?: object) =>
    app.inject({ method, url: path, headers: as(who), ...(payload ? { payload } : {}) });
  const send = (from: string, to: string, clientId: string, body = "Hello there") => call("POST", "/v1/messages", from, { to, clientId, body });

  beforeAll(async () => {
    await pool.query("truncate users, companies cascade");
    const ids = [ANA, BEN, CAL, DIA];
    await db.insert(schema.users).values(ids.map((id, i) => ({ id, email: `n${i}@example.com`, state: "active" as const })));
    await db.insert(schema.profiles).values(ids.map((userId, i) => ({ userId, handle: ["ana-k", "ben-o", "cal-r", "dia-m"][i]!, displayName: `Member ${i}` })));
    await app.ready();
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("connects after the other member accepts", async () => {
    expect((await call("PUT", "/v1/people/ben-o/connection", ANA)).json().state).toBe("pending_outgoing");
    expect((await call("GET", "/v1/network/requests", BEN)).json().items[0].handle).toBe("ana-k");
    expect((await call("PUT", "/v1/people/ana-k/connection", BEN)).json().state).toBe("connected");
  });

  it("does not let a declined requester ask again", async () => {
    await call("PUT", "/v1/people/dia-m/connection", CAL);
    expect((await call("DELETE", "/v1/people/cal-r/connection", DIA)).json().state).toBe("none");
    expect((await call("PUT", "/v1/people/dia-m/connection", CAL)).statusCode).toBe(409);
  });

  it("stores a retried send once and delivers it live between connections", async () => {
    const ws = await app.injectWS("/v1/live", { headers: as(BEN) });
    const events: { type: string }[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const first = await send(ANA, "ben-o", "client-0001");
    const again = await send(ANA, "ben-o", "client-0001");
    expect(first.statusCode).toBe(201);
    expect(first.json().delivered).toBe(true);
    expect(again.json().id).toBe(first.json().id);
    await new Promise((r) => setTimeout(r, 50));
    expect(events.filter((e) => e.type === "message")).toHaveLength(1);
    ws.terminate();
    const conv = first.json().conversationId;
    expect((await call("GET", `/v1/conversations/${conv}/messages`, BEN)).json().items).toHaveLength(1);
  });

  it("holds a stranger's message as a request and delivers nothing once declined", async () => {
    const ws = await app.injectWS("/v1/live", { headers: as(DIA) });
    const events: { type: string }[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const req = await send(ANA, "dia-m", "client-0002", "Could we talk about the audit role?");
    expect(req.json().delivered).toBe(false);
    const conv = req.json().conversationId;
    expect((await call("POST", `/v1/conversations/${conv}/decline`, DIA)).json().state).toBe("declined");
    expect((await send(ANA, "dia-m", "client-0003", "Following up")).json().error).toBe("request_declined");
    await new Promise((r) => setTimeout(r, 50));
    expect(events.some((e) => e.type === "message")).toBe(false);
    ws.terminate();
    expect((await call("GET", "/v1/conversations", DIA)).json().items).toHaveLength(0);
    expect((await call("GET", `/v1/conversations/${conv}/messages`, DIA)).statusCode).toBe(404);
  });

  it("delivers a request's messages once it is accepted", async () => {
    const req = await send(CAL, "ben-o", "client-0004", "Hi Ben");
    const conv = req.json().conversationId;
    expect((await send(BEN, "cal-r", "client-0005", "Hi")).json().error).toBe("accept_request_first");
    await call("POST", `/v1/conversations/${conv}/accept`, BEN);
    expect((await send(BEN, "cal-r", "client-0005", "Hi")).json().delivered).toBe(true);
  });

  it("makes a block cancel the connection and hide both sides", async () => {
    expect((await call("PUT", "/v1/people/ana-k/block", BEN)).statusCode).toBe(204);
    expect((await call("GET", "/v1/profiles/ben-o", ANA)).statusCode).toBe(404);
    expect((await send(ANA, "ben-o", "client-0006")).statusCode).toBe(404);
    expect((await call("GET", "/v1/conversations", ANA)).json().items.some((c: { with: { handle: string } }) => c.with.handle === "ben-o")).toBe(false);
    await call("DELETE", "/v1/people/ana-k/block", BEN);
    expect((await call("PUT", "/v1/people/ben-o/connection", ANA)).json().state).toBe("pending_outgoing");
  });
});
