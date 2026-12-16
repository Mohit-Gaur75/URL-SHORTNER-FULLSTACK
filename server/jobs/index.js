const { Queue, Worker } = require("bullmq");
const env = require("../config/env");
const { createConnection } = require("./connection");
const { flushClicks } = require("./clickFlush.job");
const { runLinkHealthChecks } = require("./linkHealthCheck.job");
const { processWebhookDelivery } = require("./webhookDelivery.job");
const { setWebhookEnqueuer } = require("../services/webhook.service");

const QUEUE_NAME = "maintenance";
const WEBHOOK_QUEUE_NAME = "webhooks";
const FLUSH_CLICKS = "flush-clicks";
const CHECK_LINK_HEALTH = "check-link-health";
const DELIVER_WEBHOOK = "deliver-webhook";

let queue = null;
let worker = null;
let webhookQueue = null;
let webhookWorker = null;
let connections = [];

async function processor(job) {
  if (job.name === FLUSH_CLICKS) return flushClicks();
  if (job.name === CHECK_LINK_HEALTH) return runLinkHealthChecks();
  throw new Error(`Unknown job: ${job.name}`);
}

async function webhookProcessor(job) {
  if (job.name === DELIVER_WEBHOOK) return processWebhookDelivery(job.data);
  throw new Error(`Unknown webhook job: ${job.name}`);
}

async function startJobs() {
  if (!env.redisUrl) {
    console.log("ℹ️  REDIS_URL not set: background jobs are disabled");
    return;
  }
  if (worker) return;

  const queueConnection = createConnection();
  const workerConnection = createConnection();
  const webhookQueueConnection = createConnection();
  const webhookWorkerConnection = createConnection();
  connections = [
    queueConnection,
    workerConnection,
    webhookQueueConnection,
    webhookWorkerConnection,
  ];

  queue = new Queue(QUEUE_NAME, { connection: queueConnection });
  await queue.setGlobalConcurrency(1);
  await queue.upsertJobScheduler(
    FLUSH_CLICKS,
    { every: env.clickFlushIntervalSeconds * 1000 },
    {
      name: FLUSH_CLICKS,
      opts: {
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 20,
        removeOnFail: 500,
      },
    }
  );

  if (env.linkHealthCheckIntervalMinutes > 0) {
    await queue.upsertJobScheduler(
      CHECK_LINK_HEALTH,
      { every: env.linkHealthCheckIntervalMinutes * 60 * 1000 },
      {
        name: CHECK_LINK_HEALTH,
        opts: {
          attempts: 3,
          backoff: { type: "exponential", delay: 10000 },
          removeOnComplete: 20,
          removeOnFail: 100,
        },
      }
    );
  }

  worker = new Worker(QUEUE_NAME, processor, { connection: workerConnection, concurrency: 1 });
  worker.on("error", (err) => console.warn("[jobs] worker error:", err.message));
  worker.on("failed", (job, err) =>
    console.error(`[jobs] ${job?.name} failed (attempt ${job?.attemptsMade}/${job?.opts?.attempts}):`, err.message)
  );

  webhookQueue = new Queue(WEBHOOK_QUEUE_NAME, { connection: webhookQueueConnection });
  webhookWorker = new Worker(WEBHOOK_QUEUE_NAME, webhookProcessor, {
    connection: webhookWorkerConnection,
    concurrency: 5,
  });
  webhookWorker.on("error", (err) => console.warn("[jobs] webhook worker error:", err.message));
  webhookWorker.on("failed", (job, err) =>
    console.error(`[jobs] ${job?.name} failed (attempt ${job?.attemptsMade}/${job?.opts?.attempts}):`, err.message)
  );

  setWebhookEnqueuer((data) =>
    webhookQueue.add(DELIVER_WEBHOOK, data, {
      attempts: 5,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: 50,
      removeOnFail: 500,
    })
  );

  const healthLabel =
    env.linkHealthCheckIntervalMinutes > 0
      ? `, link health check every ${env.linkHealthCheckIntervalMinutes}m`
      : ", link health check disabled";
  console.log(`✅ Background jobs started (click flush every ${env.clickFlushIntervalSeconds}s${healthLabel}, webhook retries enabled)`);
}

async function stopJobs() {
  setWebhookEnqueuer(null);
  if (webhookWorker) await webhookWorker.close();
  if (webhookQueue) await webhookQueue.close();
  if (worker) await worker.close();
  if (queue) await queue.close();
  await Promise.all(connections.map((connection) => connection.quit().catch(() => {})));
  webhookWorker = null;
  webhookQueue = null;
  worker = null;
  queue = null;
  connections = [];
}

module.exports = { startJobs, stopJobs };
