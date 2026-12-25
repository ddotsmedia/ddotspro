import { randomBytes } from "node:crypto";
import { and, eq, inArray, ne, or, schema, sql, type Db } from "@relay/db";
import { canSee, orderedPair, type Relationship } from "@relay/domain";
import type { PublicProfile } from "@relay/contracts";

const { blocks, companies, companyStaff, connections, follows, profiles, users } = schema;

export type ProfileRow = typeof profiles.$inferSelect;
export interface Relation extends Relationship {
  isFollowing: boolean;
  /** The viewer hires for a verified company, which is what "recruiters" means as an audience. */
  isRecruiter: boolean;
}

/** How the viewer stands to another member. Guests and the member themselves have no relation. */
export async function relationship(db: Db, viewer: string | null, other: string): Promise<Relation> {
  if (!viewer || viewer === other) return { isConnected: false, isBlocked: false, isFollowing: false, isRecruiter: false };
  const [low, high] = orderedPair(viewer, other);
  const [[blocked], [connected], [following], [hires]] = await Promise.all([
    db.select({ x: sql`1` }).from(blocks).where(or(
      and(eq(blocks.blockerId, viewer), eq(blocks.blockedId, other)),
      and(eq(blocks.blockerId, other), eq(blocks.blockedId, viewer)),
    )).limit(1),
    db.select({ x: sql`1` }).from(connections).where(
      and(eq(connections.userLow, low), eq(connections.userHigh, high), eq(connections.state, "accepted")),
    ).limit(1),
    db.select({ x: sql`1` }).from(follows).where(
      and(eq(follows.followerId, viewer), eq(follows.followeeId, other)),
    ).limit(1),
    db.select({ x: sql`1` }).from(companyStaff).innerJoin(companies, eq(companies.id, companyStaff.companyId)).where(and(
      eq(companyStaff.userId, viewer), inArray(companyStaff.role, ["owner", "admin", "recruiter"]), eq(companies.verification, "verified"),
    )).limit(1),
  ]);
  return { isConnected: Boolean(connected), isBlocked: Boolean(blocked), isFollowing: Boolean(following), isRecruiter: Boolean(hires) };
}

/** A profile as one viewer sees it. A field they may not see is null, the same as an empty one. */
export function profileFor(p: ProfileRow, viewer: string | null, rel: Relation): PublicProfile {
  const v = { userId: viewer, isRecruiter: rel.isRecruiter };
  return {
    userId: p.userId,
    handle: p.handle,
    displayName: p.displayName,
    headline: canSee(p.headlineAudience, p.userId, v, rel) ? p.headline : null,
    about: canSee(p.aboutAudience, p.userId, v, rel) ? p.about : null,
    location: canSee(p.locationAudience, p.userId, v, rel) ? p.location : null,
    openToWork: canSee(p.openToWorkAudience, p.userId, v, rel) ? p.openToWork : null,
    isMe: viewer === p.userId,
    isFollowing: rel.isFollowing,
  };
}

/** Suspended members are not shown to anyone. */
export async function findByHandle(db: Db, handle: string) {
  const [row] = await db.select({ p: profiles }).from(profiles).innerJoin(users, eq(users.id, profiles.userId))
    .where(and(eq(sql`lower(${profiles.handle})`, handle.toLowerCase()), ne(users.state, "suspended"))).limit(1);
  return row?.p;
}

const slug = (name: string) =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()
    .slice(0, 24).replace(/^-+|-+$/g, "") || "member";

/** The member's own profile, created on their first signed-in request. Safe to call twice at once. */
export async function ownProfile(db: Db, userId: string) {
  const read = async () => (await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
  const existing = await read();
  if (existing) return existing;
  const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new Error("Session without a user");
  await db.insert(profiles).values({
    userId,
    handle: `${slug(user.name)}-${randomBytes(4).toString("hex")}`,
    displayName: user.name.trim() || "Member",
  }).onConflictDoNothing({ target: profiles.userId });
  return (await read())!;
}

/** Drizzle wraps the PostgreSQL error, whose code 23505 means a unique key was already taken. */
export const isDuplicate = (e: unknown) =>
  (e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505";
