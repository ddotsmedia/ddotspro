import { sql } from "drizzle-orm";
import { check, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";
import { jobApplications, jobs } from "./schema-work.js";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const applicationStage = pgEnum("application_stage", ["applied", "screening", "interview", "offer", "hired", "rejected"]);

/** Staff assigned to review one job. Only they (and job managers) see its applicants and shared samples. */
export const jobReviewers = pgTable(
  "job_reviewers",
  {
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.userId] }), index("job_reviewers_user_idx").on(t.userId)],
);

/** Where an application stands internally, and the stage the employer has released to the candidate. */
export const applicationStatus = pgTable("application_status", {
  applicationId: uuid("application_id").primaryKey().references(() => jobApplications.id, { onDelete: "cascade" }),
  stage: applicationStage("stage").notNull().default("applied"),
  releasedStage: applicationStage("released_stage").notNull().default("applied"),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** Private to the employer's reviewers; never returned to the candidate. */
export const applicationNotes = pgTable(
  "application_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id").notNull().references(() => jobApplications.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("application_notes_app_idx").on(t.applicationId, t.createdAt)],
);

export const workSamples = pgTable("work_samples", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** Versions are immutable: a share always shows exactly the version that was shared. */
export const workSampleVersions = pgTable(
  "work_sample_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sampleId: uuid("sample_id").notNull().references(() => workSamples.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    description: text("description"),
    /** Object key in the private media bucket; served only through short-lived signed links. */
    fileKey: text("file_key").notNull(),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("work_sample_versions_uq").on(t.sampleId, t.version), check("work_sample_bytes", sql`${t.bytes} > 0 and ${t.bytes} <= 52428800`)],
);

/** One version, shared with one job's assigned reviewers, until it expires or is revoked. */
export const workSampleShares = pgTable(
  "work_sample_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id").notNull().references(() => workSampleVersions.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    sharedBy: uuid("shared_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("work_sample_shares_job_idx").on(t.jobId)],
);

/** Every open of a shared sample, visible to its owner. */
export const workSampleAccessLog = pgTable(
  "work_sample_access_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shareId: uuid("share_id").notNull().references(() => workSampleShares.id, { onDelete: "cascade" }),
    viewerId: uuid("viewer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("work_sample_access_share_idx").on(t.shareId, t.createdAt)],
);
