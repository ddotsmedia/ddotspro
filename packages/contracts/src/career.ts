import { z } from "zod";
import { Audience } from "./audience.js";

export const AddSkillBody = z.object({ name: z.string().trim().min(1).max(60) });

export const SkillView = z.object({
  id: z.uuid(),
  name: z.string(),
  endorsements: z.number().int(),
  endorsedByMe: z.boolean(),
});
export type SkillView = z.infer<typeof SkillView>;

/** A calendar month, such as 2024-05. */
const Month = z.string().regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/);

export const ExperienceBody = z.object({
  kind: z.enum(["work", "education"]),
  title: z.string().trim().min(1).max(120),
  organization: z.string().trim().min(1).max(120),
  startMonth: Month,
  /** Left out while it is current. */
  endMonth: Month.optional(),
  description: z.string().trim().max(2_000).optional(),
  audience: Audience.default("everyone"),
});
export type ExperienceBody = z.infer<typeof ExperienceBody>;

export const ExperienceView = z.object({
  id: z.uuid(),
  kind: z.enum(["work", "education"]),
  title: z.string(),
  organization: z.string(),
  startMonth: z.string(),
  endMonth: z.string().nullable(),
  description: z.string().nullable(),
  /** Only the owner learns who else can see an entry. */
  audience: Audience.nullable(),
});
export type ExperienceView = z.infer<typeof ExperienceView>;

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
