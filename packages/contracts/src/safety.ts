import { z } from "zod";

export const ReportTarget = z.enum(["post", "reply", "profile", "job"]);
/** What a moderator can decide about. Companies are verified, not reported. */
export const DecisionTarget = z.enum([...ReportTarget.options, "company"]);

/** What the moderator needs to read before deciding. */
const Content = { targetKind: DecisionTarget, targetId: z.string(), text: z.string(), url: z.string().nullable() };

export const ReportQueue = z.object({
  items: z.array(z.object({ ...Content, scope: z.string(), reports: z.number(), reasons: z.array(z.string()), firstReportedAt: z.string() })),
});
export type ReportQueue = z.infer<typeof ReportQueue>;

export const AppealQueue = z.object({
  items: z.array(z.object({ ...Content, id: z.string(), actionId: z.string(), body: z.string(), originalReason: z.string(), createdAt: z.string() })),
});
export type AppealQueue = z.infer<typeof AppealQueue>;

export const AuditLog = z.object({
  items: z.array(z.object({
    id: z.string(), moderatorId: z.string(), action: z.string(), targetKind: DecisionTarget, targetId: z.string(),
    reason: z.string(), scope: z.string(), createdAt: z.string(),
  })),
});
export type AuditLog = z.infer<typeof AuditLog>;

/** Work for global moderators that nobody reported. */
export const StaffReviews = z.object({
  companies: z.array(z.object({ id: z.string(), slug: z.string(), name: z.string(), website: z.string().nullable(), domain: z.string().nullable() })),
  jobs: z.array(z.object({ id: z.string(), title: z.string(), company: z.string(), description: z.string() })),
  ageAppeals: z.array(z.object({ id: z.string(), name: z.string(), reasonCode: z.string().nullable(), text: z.string() })),
});
export type StaffReviews = z.infer<typeof StaffReviews>;

/** Decisions about the signed-in member's own content, account, jobs or company. */
export const MyDecisions = z.object({
  items: z.array(z.object({
    id: z.string(), action: z.string(), targetKind: DecisionTarget, text: z.string(), reason: z.string(), createdAt: z.string(),
    canAppeal: z.boolean(),
    appeal: z.enum(["open", "upheld", "overturned"]).nullable(),
  })),
});
export type MyDecisions = z.infer<typeof MyDecisions>;
