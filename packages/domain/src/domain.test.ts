import { describe, expect, it } from "vitest";
import { canSee, decodeCursor, encodeCursor, orderedPair } from "./index.js";

const owner = "00000000-0000-0000-0000-00000000000a";
const other = "00000000-0000-0000-0000-00000000000b";
const none = { isConnected: false, isBlocked: false };

describe("canSee", () => {
  it("always shows owners their own data", () => {
    expect(canSee("only_me", owner, { userId: owner }, none)).toBe(true);
  });
  it("hides members-only data from guests", () => {
    expect(canSee("members", owner, { userId: null }, none)).toBe(false);
    expect(canSee("members", owner, { userId: other }, none)).toBe(true);
  });
  it("needs a connection for connections-only data", () => {
    expect(canSee("connections", owner, { userId: other }, none)).toBe(false);
    expect(canSee("connections", owner, { userId: other }, { isConnected: true, isBlocked: false })).toBe(true);
  });
  it("shows open-to-work only to recruiters", () => {
    expect(canSee("recruiters", owner, { userId: other }, none)).toBe(false);
    expect(canSee("recruiters", owner, { userId: other, isRecruiter: true }, none)).toBe(true);
  });
  it("lets a block override even public data", () => {
    expect(canSee("everyone", owner, { userId: other }, { isConnected: true, isBlocked: true })).toBe(false);
  });
});

describe("orderedPair", () => {
  it("orders ids and refuses self-connections", () => {
    expect(orderedPair(other, owner)).toEqual([owner, other]);
    expect(() => orderedPair(owner, owner)).toThrow();
  });
});

describe("feed cursor", () => {
  it("round-trips and rejects garbage", () => {
    const c = { createdAt: "2026-12-21T06:00:00.000Z", id: owner };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(undefined)).toBeNull();
    expect(() => decodeCursor("bm9wZQ")).toThrow();
  });
});
