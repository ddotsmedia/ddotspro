import { z } from "zod";

export const CompanySlug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/, "2 to 60 lowercase letters, digits or dashes");
export const CompanyRole = z.enum(["owner", "admin", "recruiter", "editor"]);

export const CreateCompanyBody = z.object({
  slug: CompanySlug,
  name: z.string().trim().min(1).max(120),
  website: z.url({ protocol: /^https?$/ }).max(300).optional(),
  industry: z.string().trim().max(80).optional(),
  location: z.string().trim().max(120).optional(),
  about: z.string().trim().max(5_000).optional(),
});

export const CompanyView = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  website: z.string().nullable(),
  industry: z.string().nullable(),
  location: z.string().nullable(),
  about: z.string().nullable(),
  verified: z.boolean(),
  openJobs: z.number().int(),
});

/** The person, by id or by profile address. */
export const AddStaffBody = z.union([
  z.strictObject({ userId: z.uuid(), role: CompanyRole }),
  z.strictObject({ handle: z.string().max(40), role: CompanyRole }),
]);
export const VerificationBody = z.object({ domain: z.string().regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i).max(253) });

export const CreateJobBody = z
  .object({
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().min(30).max(20_000),
    location: z.string().trim().min(2).max(120),
    workMode: z.enum(["onsite", "hybrid", "remote"]),
    payMin: z.number().int().positive(),
    payMax: z.number().int().positive(),
    payCurrency: z.string().regex(/^[A-Z]{3}$/),
    payPeriod: z.enum(["hour", "month", "year"]),
  })
  .refine((j) => j.payMin <= j.payMax, { message: "payMin must not exceed payMax", path: ["payMax"] });

export const JobView = z.object({
  id: z.string(),
  company: z.object({ slug: z.string(), name: z.string(), verified: z.boolean() }),
  title: z.string(),
  description: z.string(),
  location: z.string(),
  workMode: z.string(),
  pay: z.object({ min: z.number(), max: z.number(), currency: z.string(), period: z.string() }),
  state: z.enum(["in_review", "open", "closed", "removed"]),
  publishedAt: z.string().nullable(),
});

export const JobsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** Words that must all appear in the title, the description or the company's name. */
  q: z.string().trim().max(100).optional(),
  location: z.string().trim().max(80).optional(),
  mode: z.enum(["onsite", "hybrid", "remote"]).optional(),
});
export const JobsPage = z.object({ items: z.array(JobView), nextCursor: z.string().nullable() });
export const ApplyBody = z.object({ note: z.string().trim().max(2_000).optional() });
export const ReportBody = z.object({ reason: z.enum(["scam", "fake_company", "asks_for_payment", "misleading_pay", "other"]) });
