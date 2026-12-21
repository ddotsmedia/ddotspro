import { z } from "zod";

export const Audience = z.enum(["everyone", "members", "connections", "recruiters", "only_me"]);
export const PostKind = z.enum(["post", "question", "article", "work_sample", "job"]);

export const Handle = z.string().regex(/^[a-z0-9][a-z0-9-]{2,39}$/, "3 to 40 lowercase letters, digits or dashes");

export const CreatePostBody = z.object({
  kind: PostKind.default("post"),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(10_000),
  audience: Audience.default("everyone"),
  aiAssisted: z.boolean().default(false),
});
export type CreatePostBody = z.infer<typeof CreatePostBody>;

export const PostView = z.object({
  id: z.string().uuid(),
  authorId: z.string().uuid(),
  authorName: z.string(),
  authorHandle: z.string(),
  kind: PostKind,
  title: z.string().nullable(),
  body: z.string(),
  aiAssisted: z.boolean(),
  createdAt: z.string(),
});
export type PostView = z.infer<typeof PostView>;

export const FeedQuery = z.object({
  tab: z.enum(["following", "for_you"]).default("following"),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const FeedPage = z.object({ items: z.array(PostView), nextCursor: z.string().nullable() });
export type FeedPage = z.infer<typeof FeedPage>;

export const PublicProfile = z.object({
  handle: z.string(),
  displayName: z.string(),
  headline: z.string().nullable(),
  location: z.string().nullable(),
  openToWork: z.boolean().nullable(),
});
export type PublicProfile = z.infer<typeof PublicProfile>;
export * from "./work.js";
