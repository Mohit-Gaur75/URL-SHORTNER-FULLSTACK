const Url = require("../models/url.model");
const { probeUrl } = require("../services/linkHealth.service");

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_CONCURRENCY = 5;

async function runLinkHealthChecks({
  batchSize = DEFAULT_BATCH_SIZE,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  concurrency = DEFAULT_CONCURRENCY,
  probe = probeUrl,
} = {}) {
  const cutoff = new Date(Date.now() - staleAfterMs);
  const links = await Url.find(
    {
      status: { $in: ["active", null] },
      isArchived: { $ne: true },
      $or: [
        { lastHealthCheckedAt: null },
        { lastHealthCheckedAt: { $lte: cutoff } },
      ],
    },
    { _id: 1, originalUrl: 1 }
  )
    .sort({ lastHealthCheckedAt: 1 })
    .limit(batchSize)
    .lean();

  if (!links || links.length === 0) {
    return { checked: 0, healthy: 0, warning: 0, broken: 0 };
  }

  let healthy = 0;
  let warning = 0;
  let broken = 0;

  for (let i = 0; i < links.length; i += concurrency) {
    const chunk = links.slice(i, i + concurrency);
    const results = await Promise.allSettled(
      chunk.map(async (link) => {
        const result = await probe(link.originalUrl);
        await Url.updateOne(
          { _id: link._id },
          {
            $set: {
              healthStatus: result.status,
              healthStatusCode: result.statusCode,
              healthLatencyMs: result.latencyMs,
              lastHealthCheckedAt: result.checkedAt,
              healthError: result.error,
            },
          },
          { timestamps: false }
        );
        return result.status;
      })
    );

    for (const r of results) {
      if (r.status === "fulfilled") {
        if (r.value === "healthy") healthy++;
        else if (r.value === "warning") warning++;
        else broken++;
      } else {
        broken++;
      }
    }
  }

  return { checked: links.length, healthy, warning, broken };
}

module.exports = { runLinkHealthChecks };
