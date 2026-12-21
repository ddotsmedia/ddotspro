import { z } from "zod";

export const Stage = z.enum(["applied", "screening", "interview", "offer", "hired", "rejected"]);
export type Stage = z.infer<typeof Stage>;

export const ApplicationsQueue = z.object({
  job: z.object({ id: z.string(), title: z.string() }),
  /** Managers move stages and choose reviewers. Reviewers read and add notes. */
  canManage: z.boolean(),
  items: z.array(z.object({
    id: z.string(),
    candidate: z.object({ userId: z.string(), handle: z.string(), name: z.string() }),
    note: z.string().nullable(),
    stage: Stage,
    releasedStage: Stage,
    appliedAt: z.string(),
    /** Live shares for this job. Empty for anyone who is not an assigned reviewer of it. */
    samples: z.array(z.object({ shareId: z.string(), title: z.string(), version: z.number() })),
  })),
});
export type ApplicationsQueue = z.infer<typeof ApplicationsQueue>;

export const ApplicationNotes = z.object({
  items: z.array(z.object({ id: z.string(), authorId: z.string(), author: z.string(), body: z.string(), createdAt: z.string() })),
});
export type ApplicationNotes = z.infer<typeof ApplicationNotes>;

export const MyApplications = z.object({
  items: z.array(z.object({
    id: z.string(),
    job: z.object({ id: z.string(), title: z.string(), company: z.string() }),
    stage: Stage,
    appliedAt: z.string(),
  })),
});
export type MyApplications = z.infer<typeof MyApplications>;

export const StaffList = z.object({
  items: z.array(z.object({ userId: z.string(), handle: z.string(), name: z.string(), role: z.string() })),
});
export type StaffList = z.infer<typeof StaffList>;
export const ReviewerList = z.object({
  items: z.array(z.object({ userId: z.string(), name: z.string(), role: z.string(), isReviewer: z.boolean() })),
});
export type ReviewerList = z.infer<typeof ReviewerList>;

/** Files a work sample may be, checked against their first bytes as well. */
export const SAMPLE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"] as const;
export const SAMPLE_MAX_BYTES = 10 * 1024 * 1024;

export const WorkSamples = z.object({
  items: z.array(z.object({
    id: z.string(),
    title: z.string(),
    versions: z.array(z.object({ id: z.string(), version: z.number(), description: z.string().nullable(), mime: z.string(), bytes: z.number(), createdAt: z.string() })),
  })),
});
export type WorkSamples = z.infer<typeof WorkSamples>;

export const SampleLog = z.object({
  shares: z.array(z.object({
    id: z.string(),
    version: z.number(),
    job: z.string(),
    state: z.enum(["live", "expired", "revoked"]),
    expiresAt: z.string(),
    opens: z.array(z.object({ by: z.string(), at: z.string() })),
  })),
});
export type SampleLog = z.infer<typeof SampleLog>;
