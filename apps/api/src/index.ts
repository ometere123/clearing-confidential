import { createApp } from "./app";
import type { Env } from "./env";
import { getChain } from "./hooks";
import { housekeeping, indexOnce, reconcileObligations, resolveInFlight, withLease } from "./reconcile";

export { ProposalCoordinator } from "./coordinator";
const app = createApp();

export type ScheduledJobs = { indexer: boolean; reconcile: boolean; housekeeping: boolean };

/** Cloudflare account cron slots are shared account-wide. Keep Clearing Confidential on one-minute
 * triggers and dispatch its bounded work by scheduled UTC minute: light indexing and
 * resolution every minute, reconciliation every ten minutes, housekeeping at :17. The
 * explicit dedicated-cron cases remain supported if a future account has spare slots. */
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
    const chain = getChain(env);
    const contract = env.CLEARING_CONTRACT_ID;
    const jobs = scheduledJobs(controller.cron, new Date(controller.scheduledTime));
    const job = async () => {
      if (jobs.indexer && contract) {
        await withLease(env, "indexer", INDEX_LEASE_SECONDS, now, async () => {
          await indexOnce(env, chain, contract, now, INDEX_PAGE_SIZE, INDEX_MAX_PAGES);
          await resolveInFlight(env, chain, now, 5, 2);
        });
      }
      if (jobs.reconcile && contract) {
        await withLease(env, "reconcile", RECONCILE_LEASE_SECONDS, now, () => reconcileObligations(env, chain, contract, 10, now));
      }
      if (jobs.housekeeping) {
        await withLease(env, "housekeeping", HOUSEKEEPING_LEASE_SECONDS, now, () => housekeeping(env, now));
      }
    };
    ctx.waitUntil(job().catch((e) => console.error("cron failed", controller.cron, e instanceof Error ? e.message : "error")));
  },
} satisfies ExportedHandler<Env>;
