import { Queue, Worker, type Job } from "bullmq";
import nodemailer from "nodemailer";
import { notify, queueDigest, sendPending, type NotifyInput } from "@relay/notify";
import { createDb, eq, schema } from "@relay/db";
import { searchFromEnv, sync, type Kind } from "@relay/search";

/** Background jobs: notifications, digests, file scans, feed fan-out. Each job is idempotent. */
const { db } = createDb();
const search = searchFromEnv();
const transport = nodemailer.createTransport(process.env.SMTP_URL ?? "smtp://localhost:1025");
const mailer = {
  send: async (to: string, subject: string, text: string) => {
    await transport.sendMail({ from: process.env.MAIL_FROM ?? "Relay <no-reply@relay.local>", to, subject, text });
  },
};
const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };

const worker = new Worker(
  "relay",
  async (job: Job) => {
    switch (job.name) {
      case "notify":
        // Dedupe key makes a retried job create one notification; blocks are rechecked now.
        return { created: Boolean(await notify(db, job.data as NotifyInput)) };
      case "digests": {
        const due = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.state, "active"));
        let queued = 0;
        for (const { id } of due) if (await queueDigest(db, id)) queued++;
        return { queued };
      }
      case "send-email":
        return sendPending(db, mailer);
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

// Recurring work: digests hourly (each member is due on their own period), email every minute.
const queue = new Queue("relay", { connection });
await queue.upsertJobScheduler("digests", { every: 60 * 60 * 1000 }, { name: "digests" });
await queue.upsertJobScheduler("send-email", { every: 60 * 1000 }, { name: "send-email" });

worker.on("failed", (job, err) => console.error("job failed", job?.id, err.message));
console.log("Relay worker running");
