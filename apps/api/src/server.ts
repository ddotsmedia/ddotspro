import { createDb } from "@relay/db";
import { buildApp } from "./app.js";

const { db } = createDb();
const app = buildApp(db);
await app.listen({ port: Number(process.env.API_PORT ?? 4000), host: "0.0.0.0" });
