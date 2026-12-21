import { z } from "zod";

export const AddSkillBody = z.object({ name: z.string().trim().min(1).max(60) });

export const SkillView = z.object({
  id: z.uuid(),
  name: z.string(),
  endorsements: z.number().int(),
  endorsedByMe: z.boolean(),
});
export type SkillView = z.infer<typeof SkillView>;

export const CreateEventBody = z.object({
  title: z.string().trim().min(3).max(120),
  about: z.string().trim().min(1).max(5_000),
  startsAt: z.iso.datetime({ offset: true }),
  online: z.boolean(),
  place: z.string().trim().min(2).max(300),
});
export type CreateEventBody = z.infer<typeof CreateEventBody>;

export const EventView = z.object({
  id: z.uuid(),
  title: z.string(),
  about: z.string(),
  startsAt: z.string(),
  online: z.boolean(),
  /** For an online event, the link shows only to people who are going. */
  place: z.string().nullable(),
  cancelled: z.boolean(),
  hostName: z.string(),
  hostHandle: z.string(),
  going: z.number().int(),
  isGoing: z.boolean(),
  isHost: z.boolean(),
});
export type EventView = z.infer<typeof EventView>;

export const EventsQuery = z.object({ scope: z.enum(["upcoming", "mine"]).default("upcoming") });

export const SaveKind = z.enum(["post", "job", "event"]);
export type SaveKind = z.infer<typeof SaveKind>;

export const SavedItem = z.object({
  kind: SaveKind,
  id: z.uuid(),
  title: z.string(),
  detail: z.string().nullable(),
  savedAt: z.string(),
});
export type SavedItem = z.infer<typeof SavedItem>;
