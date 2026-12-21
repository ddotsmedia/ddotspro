export type Audience = "everyone" | "members" | "connections" | "recruiters" | "only_me";

/** What the server knows about the person asking. */
export interface Viewer {
  userId: string | null;
  isRecruiter?: boolean;
}

export interface Relationship {
  isConnected: boolean;
  /** True if either side has blocked the other. */
  isBlocked: boolean;
}

/** The single rule every profile field and post goes through before it leaves the server. */
export function canSee(audience: Audience, ownerId: string, viewer: Viewer, rel: Relationship): boolean {
  if (viewer.userId === ownerId) return true;
  if (rel.isBlocked) return false;
  switch (audience) {
    case "everyone":
      return true;
    case "members":
      return viewer.userId !== null;
    case "connections":
      return viewer.userId !== null && rel.isConnected;
    case "recruiters":
      return viewer.userId !== null && viewer.isRecruiter === true;
    case "only_me":
      return false;
  }
}

/** Connections are stored once per pair, lowest id first. */
export function orderedPair(a: string, b: string): [string, string] {
  if (a === b) throw new Error("A member cannot connect to themselves");
  return a < b ? [a, b] : [b, a];
}
