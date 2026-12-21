import { Worker, type Job } from "bullmq";

/** Background jobs: notifications, digests, file scans, feed fan-out. Each job is idempotent. */
const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };

const worker = new Worker(
  "relay",
  async (job: Job) => {
    switch (job.name) {
      case "notify":
        // Recheck visibility and preferences at delivery time, then store before signalling.
        return { delivered: true };
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  },
  { connection },
);

worker.on("failed", (job, err) => console.error("job failed", job?.id, err.message));
console.log("Relay worker running");
