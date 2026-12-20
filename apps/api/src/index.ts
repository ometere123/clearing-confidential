import { createApp } from "./app";
import type { Env } from "./env";
import { getChain } from "./hooks";
import { housekeeping, indexOnce, reconcileObligations, resolveInFlight, withLease } from "./reconcile";

export { ProposalCoordinator } from "./coordinator";
const app = createApp();

export type ScheduledJobs = { indexer: boolean; reconcile: boolean; housekeeping: boolean };

/** One five-minute trigger dispatches bounded indexing and in-flight resolution every five
 * minutes, reconciliation every ten minutes, and D1 housekeeping hourly. */
export function scheduledJobs(cron: string, now: Date): ScheduledJobs {
  const minute = now.getUTCMinutes();
  switch (cron) {
    case "* * * * *":
      return { indexer: true, reconcile: minute % 10 === 0, housekeeping: minute === 17 };
    case "*/5 * * * *":
      return { indexer: true, reconcile: minute % 10 === 0, housekeeping: minute === 0 };
    case "*/10 * * * *":
      return { indexer: false, reconcile: true, housekeeping: false };
    case "17 * * * *":
      return { indexer: false, reconcile: false, housekeeping: true };
    default:
      return { indexer: false, reconcile: false, housekeeping: false };
  }
}

const INDEX_PAGE_SIZE = 50;
const INDEX_MAX_PAGES = 2;
const INDEX_LEASE_SECONDS = 120;
const RECONCILE_LEASE_SECONDS = 180;
const HOUSEKEEPING_LEASE_SECONDS = 300;

export default {
  fetch: app.fetch,
  /** Every run is bounded and lease-protected. The scheduled timestamp, not actual wake-up
   * time, selects cadence; D1 cursors and queues make interrupted work resumable. */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = Math.floor(Date.now() / 1000);
    const startedAt = Date.now();
    const chain = getChain(env);
    const contract = env.CLEARING_CONTRACT_ID;
    const jobs = scheduledJobs(controller.cron, new Date(controller.scheduledTime));
    const telemetry: Record<string, unknown> = {
      event: "ccc_scheduled_run",
      worker: "clearing-confidential-api",
      cron: controller.cron,
      scheduled_time: new Date(controller.scheduledTime).toISOString(),
      jobs,
      results: {},
    };
    const job = async () => {
      if (jobs.indexer && contract) {
        (telemetry.results as Record<string, unknown>).indexer = await withLease(env, "indexer", INDEX_LEASE_SECONDS, now, async () => {
          const indexed = await indexOnce(env, chain, contract, now, INDEX_PAGE_SIZE, INDEX_MAX_PAGES);
          const resolution = await resolveInFlight(env, chain, now, 5, 2);
          return {
            indexed_events: indexed.events,
            projected_obligations: indexed.obligations,
            projected_policies: indexed.policies,
            projection_queue_remaining: indexed.pending_projection,
            event_gap_detected: indexed.gap,
            resolved_attempts: Object.keys(resolution).length,
          };
        });
      } else if (jobs.indexer) {
        (telemetry.results as Record<string, unknown>).indexer = { skipped: "contract_unconfigured" };
      }
      if (jobs.reconcile && contract) {
        (telemetry.results as Record<string, unknown>).reconcile = await withLease(env, "reconcile", RECONCILE_LEASE_SECONDS, now, () => reconcileObligations(env, chain, contract, 10, now));
      } else if (jobs.reconcile) {
        (telemetry.results as Record<string, unknown>).reconcile = { skipped: "contract_unconfigured" };
      }
      if (jobs.housekeeping) {
        (telemetry.results as Record<string, unknown>).housekeeping = await withLease(env, "housekeeping", HOUSEKEEPING_LEASE_SECONDS, now, () => housekeeping(env, now));
      }
    };
    ctx.waitUntil(job().then(() => {
      console.info(JSON.stringify({ ...telemetry, status: "ok", duration_ms: Date.now() - startedAt }));
    }).catch((e) => {
      console.error(JSON.stringify({ ...telemetry, status: "error", error_name: e instanceof Error ? e.name : "UnknownError", duration_ms: Date.now() - startedAt }));
    }));
  },
} satisfies ExportedHandler<Env>;
