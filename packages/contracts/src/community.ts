import { z } from "zod";
import type { CompanyView, JobsPage, JobView } from "./work.js";

export type Job = z.infer<typeof JobView>;
export type JobList = z.infer<typeof JobsPage>;
export type Company = z.infer<typeof CompanyView>;

export const CommunitySlug = z.string().regex(/^[a-z0-9-]{2,60}$/);

export const CommunityView = z.object({
  slug: z.string(),
  name: z.string(),
  nameAr: z.string(),
  about: z.string(),
  aboutAr: z.string(),
  members: z.number().int(),
  isMember: z.boolean(),
});
export type CommunityView = z.infer<typeof CommunityView>;

/** The sender chooses the id, so sending the same reply again cannot post it twice. */
export const CreateReplyBody = z.object({ id: z.uuid(), body: z.string().trim().min(1).max(5_000) });

export const ReplyView = z.object({
  id: z.uuid(),
  body: z.string(),
  authorName: z.string(),
  authorHandle: z.string(),
  authorHeadline: z.string().nullable(),
  isMine: z.boolean(),
  /** Chosen by the person who asked. It is not a professional certification. */
  isSelected: z.boolean(),
  createdAt: z.string(),
});
export type ReplyView = z.infer<typeof ReplyView>;
export const RepliesPage = z.object({ items: z.array(ReplyView), nextCursor: z.string().nullable() });
export type RepliesPage = z.infer<typeof RepliesPage>;

/** Where the signed-in member stands with someone else. */
export const RelationshipView = z.object({
  connection: z.enum(["none", "pending_outgoing", "pending_incoming", "connected"]),
  isMuted: z.boolean(),
});
export type RelationshipView = z.infer<typeof RelationshipView>;
export const PeopleList = z.object({ items: z.array(z.object({ handle: z.string(), name: z.string() })) });
export type PeopleList = z.infer<typeof PeopleList>;

/** A company the signed-in member works on, with what their role allows. */
export const MyCompany = z.object({ slug: z.string(), name: z.string(), role: z.string(), canPostJobs: z.boolean() });
export type MyCompany = z.infer<typeof MyCompany>;

/** Members worth following, with how many networks they share with the viewer. */
export const SuggestionList = z.object({
  items: z.array(z.object({ handle: z.string(), name: z.string(), headline: z.string().nullable(), sharedNetworks: z.number().int() })),
});
export type SuggestionList = z.infer<typeof SuggestionList>;
