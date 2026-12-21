import { index, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const reportTarget = pgEnum("report_target", ["post", "reply", "profile", "job", "company"]);
export const reportReason = pgEnum("report_reason", ["spam", "scam", "harassment", "hate", "violence", "sexual", "misinformation", "impersonation", "other"]);
export const reportState = pgEnum("report_state", ["open", "actioned", "dismissed"]);
export const moderationActionKind = pgEnum("moderation_action_kind", ["remove", "dismiss", "restore", "approve", "reject"]);
export const appealState = pgEnum("appeal_state", ["open", "upheld", "overturned"]);

/** Who may moderate where. scope "global" covers everything; otherwise a community id. */
export const moderators = pgTable(
  "moderators",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scope] })],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    targetKind: reportTarget("target_kind").notNull(),
    targetId: uuid("target_id").notNull(),
    reason: reportReason("reason").notNull(),
    details: text("details"),
    /** "global", or the community the content belongs to, so community moderators see only theirs. */
    scope: text("scope").notNull().default("global"),
    state: reportState("state").notNull().default("open"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reports_once_uq").on(t.reporterId, t.targetKind, t.targetId),
    index("reports_queue_idx").on(t.scope, t.state, t.createdAt),
    index("reports_target_idx").on(t.targetKind, t.targetId),
  ],
);

/** Append-only audit log of every moderation decision (a trigger refuses updates and deletes). */
export const moderationActions = pgTable(
  "moderation_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moderatorId: uuid("moderator_id").notNull().references(() => users.id),
    action: moderationActionKind("action").notNull(),
    targetKind: reportTarget("target_kind").notNull(),
    targetId: uuid("target_id").notNull(),
    ownerId: uuid("owner_id").references(() => users.id),
    reason: text("reason").notNull(),
    scope: text("scope").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("moderation_actions_target_idx").on(t.targetKind, t.targetId), index("moderation_actions_created_idx").on(t.createdAt)],
);

/** One appeal per action, decided by a different moderator than the one who acted. */
export const appeals = pgTable(
  "appeals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actionId: uuid("action_id").notNull().references(() => moderationActions.id),
    appellantId: uuid("appellant_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    state: appealState("state").notNull().default("open"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: at("decided_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("appeals_once_uq").on(t.actionId), index("appeals_open_idx").on(t.state, t.createdAt)],
);
