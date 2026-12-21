import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

/** Muting hides someone's posts from you without telling them; unlike a block it changes nothing for them. */
export const mutes = pgTable(
  "mutes",
  {
    muterId: uuid("muter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    mutedId: uuid("muted_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: at("created_at"),
  },
  (t) => [primaryKey({ columns: [t.muterId, t.mutedId] }), check("mutes_not_self", sql`${t.muterId} <> ${t.mutedId}`)],
);

export const conversationState = pgEnum("conversation_state", ["requested", "accepted", "declined"]);

/**
 * One conversation per unordered pair (user_low < user_high). Between connections it starts
 * accepted; otherwise the first message is a request the recipient must accept before anything
 * is delivered. A declined request delivers nothing, ever.
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userLow: uuid("user_low").notNull().references(() => users.id, { onDelete: "cascade" }),
    userHigh: uuid("user_high").notNull().references(() => users.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    state: conversationState("state").notNull(),
    lastMessageAt: at("last_message_at"),
    createdAt: at("created_at"),
  },
  (t) => [
    uniqueIndex("conversations_pair_uq").on(t.userLow, t.userHigh),
    check("conversations_ordered_pair", sql`${t.userLow} < ${t.userHigh}`),
    index("conversations_low_idx").on(t.userLow, t.lastMessageAt.desc()),
    index("conversations_high_idx").on(t.userHigh, t.lastMessageAt.desc()),
  ],
);

/** Stored before delivery. (sender, client_id) makes a retried send create one message. */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    body: text("body").notNull(),
    createdAt: at("created_at"),
  },
  (t) => [
    uniqueIndex("messages_client_uq").on(t.senderId, t.clientId),
    index("messages_conversation_idx").on(t.conversationId, t.createdAt.desc(), t.id.desc()),
    check("messages_body_length", sql`char_length(${t.body}) between 1 and 5000`),
  ],
);
