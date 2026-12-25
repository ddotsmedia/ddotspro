import type { PostView } from "@relay/contracts";
import { canSee } from "@relay/domain";
import { and, eq, inArray, schema, sql, type Db } from "@relay/db";
import { relationship, type ProfileRow } from "./members.js";

const { blocks, communities, posts, profiles, reactions } = schema;

export type PostRow = typeof posts.$inferSelect;
export type FoundPost = { p: PostRow; author: ProfileRow; connected: boolean };

/** The headline beside a post or reply follows the same privacy setting as the one on the profile. */
export const headlineFor = (author: ProfileRow, viewer: string | null, isConnected: boolean) =>
  canSee(author.headlineAudience, author.userId, { userId: viewer }, { isConnected, isBlocked: false }) ? author.headline : null;

/** Posts as one viewer sees them. The caller has already checked that the viewer may read each row. */
export async function viewPosts(db: Pick<Db, "select">, rows: FoundPost[], viewer: string | null): Promise<PostView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.p.id);
  const communityIds = [...new Set(rows.flatMap((r) => r.p.communityId ?? []))];
  const [helpful, places] = await Promise.all([
    db.select({
      postId: reactions.postId,
      n: sql<number>`count(*)::int`,
      mine: sql<boolean>`coalesce(bool_or(${reactions.userId} = ${viewer}::uuid), false)`,
    }).from(reactions).where(and(inArray(reactions.postId, ids), eq(reactions.kind, "helpful"))).groupBy(reactions.postId),
    communityIds.length ? db.select().from(communities).where(inArray(communities.id, communityIds)) : [],
  ]);
  return rows.map(({ p, author, connected }) => {
    const place = places.find((c) => c.id === p.communityId);
    const marks = helpful.find((h) => h.postId === p.id);
    return {
      id: p.id, authorId: p.authorId, authorName: author.displayName, authorHandle: author.handle,
      authorHeadline: headlineFor(author, viewer, connected),
      kind: p.kind, title: p.title, body: p.body, audience: p.audience, aiAssisted: p.aiAssisted,
      isMine: viewer === p.authorId, createdAt: p.createdAt.toISOString(),
      community: place ? { slug: place.slug, name: place.name, nameAr: place.nameAr } : null,
      replyCount: p.replyCount, helpfulCount: marks?.n ?? 0, isHelpful: marks?.mine ?? false,
      hasAnswer: p.selectedReplyId !== null,
    };
  });
}

/** One published post, or null when it is missing or this viewer may not read it. */
export async function readablePost(db: Db, id: string, viewer: string | null): Promise<FoundPost | null> {
  const [row] = await db.select({ p: posts, author: profiles }).from(posts)
    .innerJoin(profiles, eq(profiles.userId, posts.authorId))
    .where(and(eq(posts.id, id), eq(posts.state, "published"), notBlocked(null, posts.authorId))).limit(1);
  if (!row) return null;
  const rel = await relationship(db, viewer, row.p.authorId);
  return canSee(row.p.audience, row.p.authorId, { userId: viewer }, rel) ? { ...row, connected: rel.isConnected } : null;
}

/** Query condition: leaves out suspended people, and those on either side of a block with this viewer. */
export const notBlocked = (viewer: string | null, column: typeof posts.authorId | typeof schema.replies.authorId | typeof profiles.userId) =>
  viewer
    ? sql`${isActive(column)} and not exists (select 1 from ${blocks} where (${blocks.blockerId} = ${viewer} and ${blocks.blockedId} = ${column})
        or (${blocks.blockedId} = ${viewer} and ${blocks.blockerId} = ${column}))`
    : isActive(column);

const isActive = (column: typeof posts.authorId | typeof schema.replies.authorId | typeof profiles.userId) =>
  sql`not exists (select 1 from ${schema.users} where ${schema.users.id} = ${column} and ${schema.users.state} = 'suspended')`;

/** Query condition: leaves out people this viewer has muted. */
export const notMuted = (viewer: string | null) => {
  const m = schema.mutes;
  return viewer ? sql`not exists (select 1 from ${m} where ${m.muterId} = ${viewer} and ${m.mutedId} = ${posts.authorId})` : undefined;
};

/** Query column: whether the viewer and this post's or reply's author are connected. */
export const connectedTo = (viewer: string | null, column: typeof posts.authorId | typeof schema.replies.authorId) => {
  const c = schema.connections;
  return viewer
    ? sql<boolean>`exists (select 1 from ${c} where ${c.state} = 'accepted'
        and ${c.userLow} = least(${column}, ${viewer}::uuid) and ${c.userHigh} = greatest(${column}, ${viewer}::uuid))`
    : sql<boolean>`false`;
};
