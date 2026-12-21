import { sql } from "drizzle-orm";
import { index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const notificationKind = pgEnum("notification_kind", [
  "connection_request", "connection_accepted", "message_request", "job_application", "application_update", "moderation", "reply", "answer_selected",
]);
export const digestFrequency = pgEnum("digest_frequency", ["off", "daily", "weekly"]);

/** (user_id, dedupe_key) is unique, so a retried job or request creates one notification. */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "cascade" }),
    subjectId: text("subject_id"),
    dedupeKey: text("dedupe_key").notNull(),
    readAt: at("read_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notifications_dedupe_uq").on(t.userId, t.dedupeKey), index("notifications_user_idx").on(t.userId, t.createdAt.desc())],
);

export const notificationSettings = pgTable("notification_settings", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  digest: digestFrequency("digest").notNull().default("weekly"),
  /** Set by the one-click unsubscribe link; no marketing or digest email is sent after it. */
  unsubscribedAt: at("unsubscribed_at"),
  lastDigestAt: at("last_digest_at"),
});

/** Emails are written here first and sent by the worker, so a retry never sends twice. */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    dedupeKey: text("dedupe_key").notNull(),
    /** The content an email is about, so removing that content cancels the email. */
    subjectId: text("subject_id"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    sentAt: at("sent_at"),
    cancelledAt: at("cancelled_at"),
  },
  (t) => [uniqueIndex("email_outbox_dedupe_uq").on(t.userId, t.dedupeKey), index("email_outbox_pending_idx").on(t.createdAt).where(sql`sent_at is null and cancelled_at is null`)],
);
