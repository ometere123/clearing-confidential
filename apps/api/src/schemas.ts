// Request schemas of the public HTTP API, shared by the route handlers AND the documentation generator, so the published
// reference can never drift from what the server actually validates.
import { z } from "zod";

export const HEX64 = /^[0-9a-f]{64}$/;
export const GADDR = /^G[A-Z2-7]{55}$/;
export const ROLES = ["owner", "treasury_approver", "accountant", "reviewer"] as const;

export const SnapshotZ = z.object({ network: z.string(), contract_id: z.string(), token_id: z.string(), ledger: z.union([z.number(), z.string()]), objective_version: z.number(),
  parties: z.array(z.record(z.string(), z.any())).max(64), edges: z.array(z.record(z.string(), z.any())).max(256) });

export const S = {
  challenge: z.object({ address: z.string().regex(GADDR) }),
  sessionVerify: z.object({ address: z.string().regex(GADDR), nonce: z.string().length(32), signature_b64: z.string().min(80).max(100) }),
  orgCreate: z.object({ name: z.string().min(1).max(120) }),
  memberSet: z.object({ address: z.string().regex(GADDR), role: z.enum(ROLES) }),
  invitationCreate: z.object({ address: z.string().regex(GADDR), role: z.enum(ROLES) }),
  solve: z.object({ snapshot: SnapshotZ }),
  verify: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("certificate"), snapshot: SnapshotZ, result: z.record(z.string(), z.any()) }),
    z.object({ kind: z.literal("receipt"), batch_id: z.string().regex(HEX64) }),
  ]),
  frontier: z.object({ snapshot: SnapshotZ, party: z.string(), caps: z.array(z.string().regex(/^(0|[1-9][0-9]{0,38})$/)).min(1).max(16) }),
  snapshotCreate: z.object({ obligation_ids: z.array(z.string().regex(HEX64)).min(1).max(64) }),
  proposalCreate: z.object({ snapshot_id: z.string().min(1).max(64) }),
  empty: z.object({}).strict(),
  approval: z.object({ address: z.string().regex(GADDR), entry_xdr: z.string().max(16384), valid_until: z.number().int(), signature_b64: z.string().min(80).max(100) }),
  jointCreate: z.object({ kind: z.enum(["cancel", "resolve_dispute"]), obligation_id: z.string().regex(/^[0-9a-f]{64}$/) }),
  entityAdd: z.object({ address: z.string().regex(GADDR), label: z.string().min(1).max(120) }),
  networkRemove: z.object({ org_id: z.string().min(3).max(64) }),
  networkCreate: z.object({ name: z.string().min(1).max(120) }),
  networkInvite: z.object({ org_id: z.string().min(3).max(64) }),
  share: z.object({ network_id: z.string().min(3).max(64) }),
};
