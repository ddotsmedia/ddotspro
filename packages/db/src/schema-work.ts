import { sql } from "drizzle-orm";
import { check, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const companyRole = pgEnum("company_role", ["owner", "admin", "recruiter", "editor"]);
export const verificationState = pgEnum("verification_state", ["unverified", "pending", "verified", "rejected"]);
export const jobState = pgEnum("job_state", ["in_review", "open", "closed", "removed"]);
export const workMode = pgEnum("work_mode", ["onsite", "hybrid", "remote"]);
export const payPeriod = pgEnum("pay_period", ["hour", "month", "year"]);

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    website: text("website"),
    industry: text("industry"),
    location: text("location"),
    about: text("about"),
    verification: verificationState("verification").notNull().default("unverified"),
    /** Domain the employer asked to prove; verified by DNS or work email before `verified`. */
    verificationDomain: text("verification_domain"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("companies_slug_lower_uq").on(sql`lower(${t.slug})`),
    check("companies_slug_format", sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{1,59}$'`),
  ],
);

/** Staff roles are read on every request, so removing a row removes access at once. */
export const companyStaff = pgTable(
  "company_staff",
  {
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: companyRole("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] }), index("company_staff_user_idx").on(t.userId)],
);

/** Every listing shows pay: min and max are required. */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    postedBy: uuid("posted_by").notNull().references(() => users.id),
    title: text("title").notNull(),
    description: text("description").notNull(),
    location: text("location").notNull(),
    workMode: workMode("work_mode").notNull(),
    payMin: integer("pay_min").notNull(),
    payMax: integer("pay_max").notNull(),
    payCurrency: text("pay_currency").notNull(),
    payPeriod: payPeriod("pay_period").notNull(),
    state: jobState("state").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("jobs_pay_range", sql`${t.payMin} > 0 and ${t.payMin} <= ${t.payMax}`),
    check("jobs_currency", sql`${t.payCurrency} ~ '^[A-Z]{3}$'`),
    index("jobs_open_idx").on(t.state, t.publishedAt.desc(), t.id.desc()),
    index("jobs_company_idx").on(t.companyId),
  ],
);

export const jobApplications = pgTable(
  "job_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("job_applications_once_uq").on(t.jobId, t.userId)],
);

export const jobReports = pgTable(
  "job_reports",
  {
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.reporterId] })],
);
