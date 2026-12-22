import { createDb } from "@relay/db";
import { reindexAll, searchFromEnv } from "@relay/search";
import { buildApp } from "./app.js";

const { db } = createDb();
const search = searchFromEnv();
// Without OpenSearch the index lives in this process, so it starts empty and is filled from the database.
if (!process.env.OPENSEARCH_URL) await reindexAll(db, search);
const app = buildApp(db, search);
await app.listen({ port: Number(process.env.API_PORT ?? 4000), host: "0.0.0.0" });
