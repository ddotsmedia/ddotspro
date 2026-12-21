import { createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, schema, sql, type Db } from "@relay/db";

const { blocks, emailOutbox, notifications, notificationSettings, users } = schema;
export type NotificationKind = (typeof schema.notificationKind.enumValues)[number];

export interface NotifyInput {
  userId: string;
  kind: NotificationKind;
  actorId?: string | null;
  subjectId?: string | null;
  /** Same key, same notification: retries and duplicate events collapse into one row. */
  dedupeKey: string;
}

/**
 * Creates one in-app notification. Visibility is rechecked at delivery time: nothing is
 * created when the recipient and the actor are in a block relationship.
 */
export async function notify(db: Db, n: NotifyInput): Promise<{ id: string } | null> {
  if (n.actorId) {
    if (n.actorId === n.userId) return null;
    const [blocked] = await db.select({ x: sql`1` }).from(blocks).where(or(
      and(eq(blocks.blockerId, n.userId), eq(blocks.blockedId, n.actorId)),
      and(eq(blocks.blockerId, n.actorId), eq(blocks.blockedId, n.userId)),
    )).limit(1);
    if (blocked) return null;
  }
  const [row] = await db.insert(notifications).values({
    userId: n.userId, kind: n.kind, actorId: n.actorId ?? null, subjectId: n.subjectId ?? null, dedupeKey: n.dedupeKey,
  }).onConflictDoNothing().returning({ id: notifications.id });
  return row ?? null;
}

const PERIOD_MS = { daily: 86_400_000, weekly: 7 * 86_400_000 } as const;

/**
 * Writes the digest email for one member into the outbox, or returns null when nothing is due:
 * digest off, unsubscribed, too soon, or nothing unread. The period key makes it idempotent.
 */
export async function queueDigest(db: Db, userId: string, now = new Date()) {
  const [s] = await db.select().from(notificationSettings).where(eq(notificationSettings.userId, userId)).limit(1);
  const digest = s?.digest ?? "weekly";
  if (digest === "off" || s?.unsubscribedAt) return null;
  const since = s?.lastDigestAt ?? new Date(now.getTime() - PERIOD_MS[digest]);
  if (s?.lastDigestAt && now.getTime() - s.lastDigestAt.getTime() < PERIOD_MS[digest]) return null;
  const unread = await db.select({ kind: notifications.kind }).from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), gt(notifications.createdAt, since)))
    .orderBy(desc(notifications.createdAt)).limit(50);
  if (unread.length === 0) return null;
  const counts = new Map<string, number>();
  for (const u of unread) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);
  const lines = [...counts].map(([k, n]) => `• ${n} × ${k.replaceAll("_", " ")}`);
  const period = Math.floor(now.getTime() / PERIOD_MS[digest]);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(emailOutbox).values({
      userId, dedupeKey: `digest:${digest}:${period}`,
      subject: `Your Relay ${digest} summary`,
      body: `Here is what happened on Relay:\n\n${lines.join("\n")}\n\nUnsubscribe: ${unsubscribeUrl(userId)}`,
    }).onConflictDoNothing().returning({ id: emailOutbox.id });
    await tx.insert(notificationSettings).values({ userId, lastDigestAt: now })
      .onConflictDoUpdate({ target: notificationSettings.userId, set: { lastDigestAt: now } });
    return row ?? null;
  });
}

export interface Mailer { send(to: string, subject: string, body: string): Promise<void> }

/**
 * Sends pending outbox emails. Each row is claimed by setting sent_at first, so two workers
 * never send the same email. Unsubscribed members' pending emails are cancelled, not sent.
 */
export async function sendPending(db: Db, mailer: Mailer, limit = 50) {
  const rows = await db.select({ e: emailOutbox, email: users.email, unsub: notificationSettings.unsubscribedAt }).from(emailOutbox)
    .innerJoin(users, eq(users.id, emailOutbox.userId))
    .leftJoin(notificationSettings, eq(notificationSettings.userId, emailOutbox.userId))
    .where(and(isNull(emailOutbox.sentAt), isNull(emailOutbox.cancelledAt))).limit(limit);
  let sent = 0;
  const cancel = rows.filter((r) => r.unsub).map((r) => r.e.id);
  if (cancel.length) await db.update(emailOutbox).set({ cancelledAt: new Date() }).where(inArray(emailOutbox.id, cancel));
  for (const r of rows.filter((x) => !x.unsub)) {
    const [claimed] = await db.update(emailOutbox).set({ sentAt: new Date() })
      .where(and(eq(emailOutbox.id, r.e.id), isNull(emailOutbox.sentAt))).returning({ id: emailOutbox.id });
    if (!claimed) continue;
    try { await mailer.send(r.email, r.e.subject, r.e.body); sent++; }
    catch (err) { await db.update(emailOutbox).set({ sentAt: null }).where(eq(emailOutbox.id, r.e.id)); throw err; }
  }
  return { sent, cancelled: cancel.length };
}

const secret = () => process.env.AUTH_SECRET ?? "dev-only-secret-change-me-0123456789";
export function unsubscribeToken(userId: string) {
  return `${userId}.${createHmac("sha256", secret()).update(`unsubscribe:${userId}`).digest("base64url")}`;
}
export function verifyUnsubscribeToken(token: string): string | null {
  const [userId, sig] = token.split(".");
  if (!userId || !sig) return null;
  const expected = unsubscribeToken(userId).split(".")[1]!;
  const a = Buffer.from(sig), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? userId : null;
}
export const unsubscribeUrl = (userId: string) =>
  `${process.env.AUTH_URL ?? "http://localhost:4000"}/v1/notifications/unsubscribe?token=${unsubscribeToken(userId)}`;
