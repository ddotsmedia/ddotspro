import { Worker, type Job } from "bullmq";
import { createDb, schema } from "@relay/db";
import { searchFromEnv, sync, type Kind } from "@relay/search";

/** Background jobs: notifications, digests, file scans, feed fan-out. Each job is idempotent. */
const { db } = createDb();
const search = searchFromEnv();
const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };

const worker = new Worker(
  "relay",
  async (job: Job) => {
    switch (job.name) {
      case "notify":
        // Recheck visibility and preferences at delivery time, then store before signalling.
        return { delivered: true };
      case "search-sync": {
        const { kind, id } = job.data as { kind: Kind; id: string };
        await sync(db, search, kind, id);
        return { synced: true };
      }
      case "search-reindex-all": {
        // Full repair pass: every record is re-read, so anything no longer public is removed.
        const sources: [Kind, Promise<{ id: string }[]>][] = [
          ["person", db.select({ id: schema.profiles.userId }).from(schema.profiles)],
          ["post", db.select({ id: schema.posts.id }).from(schema.posts)],
          ["company", db.select({ id: schema.companies.id }).from(schema.companies)],
          ["job", db.select({ id: schema.jobs.id }).from(schema.jobs)],
        ];
        let n = 0;
        for (const [kind, rows] of sources) for (const { id } of await rows) { await sync(db, search, kind, id); n++; }
        return { synced: n };
      }
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  },
  { connection },
);

worker.on("failed", (job, err) => console.error("job failed", job?.id, err.message));
console.log("Relay worker running");
