import { sql } from "drizzle-orm";
import { boolean, check, index, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const createdAt = () => timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow();

/** A skill a member lists on their profile. Names are unique per member, ignoring case. */
export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("skills_user_name_uq").on(t.userId, sql`lower(${t.name})`),
    check("skills_name_length", sql`char_length(${t.name}) between 1 and 60`),
  ],
);

/** A connection vouching for one skill. One per person per skill. */
export const endorsements = pgTable(
  "endorsements",
  {
    skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
    endorserId: uuid("endorser_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.endorserId] })],
);

/** A professional event: a meetup, webinar or conference session, online or in person. */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    about: text("about").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    online: boolean("online").notNull(),
    /** A city or venue for in-person events, a joining link for online ones. */
    place: text("place").notNull(),
    cancelled: boolean("cancelled").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("events_starts_idx").on(t.startsAt, t.id), index("events_host_idx").on(t.hostId)],
);

export const eventAttendees = pgTable(
  "event_attendees",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] }), index("event_attendees_user_idx").on(t.userId)],
);

export const saveKind = pgEnum("save_kind", ["post", "job", "event"]);

/** Something a member bookmarked to come back to. Only they see it. */
export const saves = pgTable(
  "saves",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: saveKind("kind").notNull(),
    targetId: uuid("target_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.targetId] }), index("saves_user_created_idx").on(t.userId, t.createdAt.desc())],
);
