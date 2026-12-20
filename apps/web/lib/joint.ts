"use client";
// Mutual obligation actions (cancel an accepted/disputed obligation; resolve a dispute). Both parties authorise ONE on-chain call,
// each in their own wallet. The browser verifies the authorisation it is asked to sign against the pinned deployment first.
import { verifyJointAuthorization } from "@clearing-confidential/soroban";
import { api } from "./api";
import { PINNED, trustedLatestLedger } from "./trust";
import { signAuth, walletPassphrase, WalletError } from "./wallet";

export type JointKind = "cancel" | "resolve_dispute";
export const JOINT_LABEL: Record<JointKind, string> = { cancel: "Cancel by mutual agreement", resolve_dispute: "Resolve dispute" };
export const startJoint = (kind: JointKind, obligationId: string) => api("POST", "/v1/joint-actions", { kind, obligation_id: obligationId });
export const myJointActions = async () => (await api("GET", "/v1/me/joint-actions")).actions as any[];
export const jointFor = async (obligationId: string) => (await api("GET", `/v1/obligations/${obligationId}/joint-actions`)).actions as any[];

/** Verify the request locally, ask the wallet to sign exactly that authorisation, and hand the signature to the API. */
export async function signJoint(action: any, signer: string): Promise<any> {
  const req = action.my_request; if (!req) throw new Error("There is nothing left for you to sign.");
  const wp = await walletPassphrase();
  if (wp !== PINNED.passphrase) throw new WalletError("WRONG_NETWORK", "Your wallet is not on Stellar Testnet (or its network could not be read). Nothing was signed.");
  const verified = verifyJointAuthorization({ req, call: { method: action.kind, id: action.obligation_id, version: action.obligation_version }, trusted: PINNED, latestLedger: await trustedLatestLedger(), signer });
  const sig = await signAuth(verified.preimageXdr, signer, PINNED.passphrase);
  return api("POST", `/v1/joint-actions/${action.id}/signatures`, { address: signer, entry_xdr: req.entry_xdr, valid_until: req.valid_until, signature_b64: sig });
}
