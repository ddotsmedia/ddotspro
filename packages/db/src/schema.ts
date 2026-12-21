import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { communities } from "./schema-community.js";

/** Milliseconds, the precision of a JavaScript Date, so a feed cursor matches its row exactly. */
const createdAt = () => timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** Who may see a profile field or a post. */
export const audience = pgEnum("audience", ["everyone", "members", "connections", "recruiters", "only_me"]);
export const accountState = pgEnum("account_state", ["pending", "active", "suspended", "deleted"]);
export const postKind = pgEnum("post_kind", ["post", "question", "article", "work_sample", "job"]);
export const postState = pgEnum("post_state", ["published", "hidden", "removed"]);
export const connectionState = pgEnum("connection_state", ["pending", "accepted", "declined", "withdrawn"]);
export const reactionKind = pgEnum("reaction_kind", ["helpful", "insightful", "celebrate", "support"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    /** Better Auth core fields. Display names live on profiles; this is the sign-up name. */
    name: text("name").notNull().default(""),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    state: accountState("state").notNull().default("pending"),
    /** Outcome of the approved age check. Raw identity evidence is never stored here. */
    ageCheckedAt: timestamp("age_checked_at", { withTimezone: true }),
    /** The member stated at sign-up that they are 18 or over. Not a substitute for the age check. */
    isAdult: boolean("is_adult").notNull().default(false),
    locale: text("locale").notNull().default("en"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`)],
);

export const profiles = pgTable(
  "profiles",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    headline: text("headline"),
    about: text("about"),
    location: text("location"),
    headlineAudience: audience("headline_audience").notNull().default("everyone"),
    aboutAudience: audience("about_audience").notNull().default("everyone"),
    locationAudience: audience("location_audience").notNull().default("everyone"),
    openToWork: boolean("open_to_work").notNull().default(false),
    openToWorkAudience: audience("open_to_work_audience").notNull().default("recruiters"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("profiles_handle_lower_uq").on(sql`lower(${t.handle})`),
    check("profiles_handle_format", sql`${t.handle} ~ '^[a-z0-9][a-z0-9-]{2,39}$'`),
  ],
);

/** One-way: following needs no consent. */
export const follows = pgTable(
  "follows",
  {
    followerId: uuid("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followeeId] }),
    check("follows_not_self", sql`${t.followerId} <> ${t.followeeId}`),
    index("follows_followee_idx").on(t.followeeId),
  ],
);

/**
 * A connection is mutual and needs acceptance. One row per unordered pair:
 * user_low < user_high always, so the pair can only exist once.
 */
export const connections = pgTable(
  "connections",
  {
    userLow: uuid("user_low").notNull().references(() => users.id, { onDelete: "cascade" }),
    userHigh: uuid("user_high").notNull().references(() => users.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    state: connectionState("state").notNull().default("pending"),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userLow, t.userHigh] }),
    check("connections_ordered_pair", sql`${t.userLow} < ${t.userHigh}`),
    check("connections_requester_in_pair", sql`${t.requestedBy} in (${t.userLow}, ${t.userHigh})`),
  ],
);

/** A block overrides follows, connections, messages and recommendations in both directions. */
export const blocks = pgTable(
  "blocks",
  {
    blockerId: uuid("blocker_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    check("blocks_not_self", sql`${t.blockerId} <> ${t.blockedId}`),
    index("blocks_blocked_idx").on(t.blockedId),
  ],
);

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: postKind("kind").notNull().default("post"),
    state: postState("state").notNull().default("published"),
    audience: audience("audience").notNull().default("everyone"),
    communityId: uuid("community_id").references((): AnyPgColumn => communities.id, { onDelete: "set null" }),
    title: text("title"),
    body: text("body").notNull(),
    /** Set by the author when AI helped write it; shown as a label and filterable. */
    aiAssisted: boolean("ai_assisted").notNull().default(false),
    /** For questions: the reply the asker selected. Same-thread rule enforced in the domain layer and by trigger. */
    selectedReplyId: uuid("selected_reply_id"),
    replyCount: integer("reply_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("posts_author_created_idx").on(t.authorId, t.createdAt.desc(), t.id.desc()),
    index("posts_community_idx").on(t.communityId, t.createdAt.desc(), t.id.desc()),
    index("posts_created_idx").on(t.createdAt.desc(), t.id.desc()),
    check("posts_body_length", sql`char_length(${t.body}) between 1 and 10000`),
  ],
);

export const replies = pgTable(
  "replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    state: postState("state").notNull().default("published"),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("replies_post_created_idx").on(t.postId, t.createdAt, t.id),
    uniqueIndex("replies_id_post_uq").on(t.id, t.postId),
  ],
);

export const reactions = pgTable(
  "reactions",
  {
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: reactionKind("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId, t.kind] })],
);

/** Every retried write returns the first result instead of acting twice. */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    actorId: uuid("actor_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    key: text("key").notNull(),
    requestDigest: text("request_digest").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.action, t.key] })],
);

/** Better Auth sessions, accounts (password or social) and verification tokens. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export * from "./schema-work.js";
export * from "./schema-social.js";
export * from "./schema-notify.js";
export * from "./schema-hiring.js";
export * from "./schema-safety.js";
export * from "./schema-age.js";
export * from "./schema-community.js";
export * from "./schema-career.js";
