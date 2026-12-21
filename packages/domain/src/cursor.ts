/**
 * Keyset cursor for feeds: (createdAt, id) descending. Stable when timestamps tie,
 * so each item appears exactly once across pages.
 */
export interface FeedCursor {
  createdAt: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function encodeCursor(c: FeedCursor): string {
  return Buffer.from(`${c.createdAt}|${c.id}`, "utf8").toString("base64url");
}

export function decodeCursor(raw: string | undefined): FeedCursor | null {
  if (!raw) return null;
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [createdAt, id] = text.split("|");
  if (!createdAt || !id || !UUID.test(id) || Number.isNaN(Date.parse(createdAt))) throw new Error("Invalid cursor");
  return { createdAt, id };
}
