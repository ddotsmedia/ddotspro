import { boolean, index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const ageCheckState = pgEnum("age_check_state", ["pending", "approved", "rejected", "appealed"]);

/**
 * Outcome of an age check. Deliberately has no column for documents, images, dates of birth
 * or names: the provider keeps the evidence, we keep only the decision and its reference.
 */
export const ageChecks = pgTable(
  "age_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref").notNull(),
    state: ageCheckState("state").notNull().default("pending"),
    meetsMinimumAge: boolean("meets_minimum_age"),
    /** Short provider reason code such as "document_unreadable"; never free text from the document. */
    reasonCode: text("reason_code"),
    appealText: text("appeal_text"),
    decidedAt: at("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("age_checks_ref_uq").on(t.provider, t.providerRef), index("age_checks_user_idx").on(t.userId, t.createdAt.desc())],
);
