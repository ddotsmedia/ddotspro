import { z } from "zod";

export const Audience = z.enum(["everyone", "members", "connections", "recruiters", "only_me"]);
export type Audience = z.infer<typeof Audience>;
