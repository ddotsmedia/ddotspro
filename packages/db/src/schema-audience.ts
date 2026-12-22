import { pgEnum } from "drizzle-orm/pg-core";

/** Who may see a profile field, a profile entry or a post. In its own file because several schema files need it while loading. */
export const audience = pgEnum("audience", ["everyone", "members", "connections", "recruiters", "only_me"]);
