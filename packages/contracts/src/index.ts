import { z } from "zod";
import { CommunitySlug } from "./community.js";

export const Audience = z.enum(["everyone", "members", "connections", "recruiters", "only_me"]);
export type Audience = z.infer<typeof Audience>;
export const PostKind = z.enum(["post", "question", "article", "work_sample", "job"]);

export const Handle = z.string().regex(/^[a-z0-9][a-z0-9-]{2,39}$/, "3 to 40 lowercase letters, digits or dashes")
  .refine((h) => !["admin", "api", "edit", "help", "me", "relay", "support"].includes(h), "This address is reserved");

export const CreatePostBody = z.object({
  kind: PostKind.default("post"),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(10_000),
  audience: Audience.default("everyone"),
  /** Slug of a community the author has joined. */
  community: CommunitySlug.optional(),
  aiAssisted: z.boolean().default(false),
});
export type CreatePostBody = z.infer<typeof CreatePostBody>;

export const PostView = z.object({
  id: z.string().uuid(),
  authorId: z.string().uuid(),
  authorName: z.string(),
  authorHandle: z.string(),
  authorHeadline: z.string().nullable(),
  kind: PostKind,
  title: z.string().nullable(),
  body: z.string(),
  audience: Audience,
  aiAssisted: z.boolean(),
  isMine: z.boolean(),
  community: z.object({ slug: z.string(), name: z.string(), nameAr: z.string() }).nullable(),
  replyCount: z.number().int(),
  helpfulCount: z.number().int(),
  isHelpful: z.boolean(),
  hasAnswer: z.boolean(),
  createdAt: z.string(),
});
export type PostView = z.infer<typeof PostView>;

export const PageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const FeedQuery = PageQuery.extend({ tab: z.enum(["following", "for_you"]).default("following") });

export const FeedPage = z.object({ items: z.array(PostView), nextCursor: z.string().nullable() });
export type FeedPage = z.infer<typeof FeedPage>;

export const PublicProfile = z.object({
  userId: z.uuid(),
  handle: z.string(),
  displayName: z.string(),
  headline: z.string().nullable(),
  about: z.string().nullable(),
  location: z.string().nullable(),
  openToWork: z.boolean().nullable(),
  isMe: z.boolean(),
  isFollowing: z.boolean(),
});
export type PublicProfile = z.infer<typeof PublicProfile>;
export * from "./work.js";
export * from "./community.js";
export * from "./hiring.js";
export * from "./safety.js";
export * from "./career.js";

/** Who may see each profile field that has its own setting. */
export const ProfileAudiences = z.object({ headline: Audience, about: Audience, location: Audience, openToWork: Audience });
export type ProfileAudiences = z.infer<typeof ProfileAudiences>;

/** The signed-in member's own view. The email address appears nowhere else. */
export const Me = z.object({
  userId: z.uuid(),
  email: z.string(),
  profile: PublicProfile,
  isModerator: z.boolean(),
  audiences: ProfileAudiences,
});
export type Me = z.infer<typeof Me>;

export const UpdateProfileBody = z.strictObject({
  handle: Handle,
  displayName: z.string().trim().min(1).max(80),
  headline: z.string().trim().max(160),
  about: z.string().trim().max(3000),
  location: z.string().trim().max(80),
  openToWork: z.boolean(),
  audiences: ProfileAudiences,
}).partial();
export type UpdateProfileBody = z.infer<typeof UpdateProfileBody>;
