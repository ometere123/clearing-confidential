// Captures REAL request/response pairs for the developer documentation by driving the actual Worker (deterministic test chain).
// Run via `pnpm docs:capture`; output lines marked @@CAP@@ are collected into apps/web/content/generated/captures.json.
import { env, exports } from "cloudflare:workers";
import { describe, it, expect, beforeEach } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { FakeChain } from "./fake-chain";
import { setChainOverride } from "../src/hooks";
import { ENDPOINTS } from "../src/api-spec";
import snapshot from "../../web/content/fixtures/flagship-snapshot.json";
import result from "../../web/content/fixtures/flagship-result.json";

const E = env as any;
const enc = (s: string) => new TextEncoder().encode(s);
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const seed = (label: string) => Keypair.fromRawEd25519Seed(Buffer.from(enc(label.padEnd(32, "."))).subarray(0, 32));
const id = (n: number) => n.toString(16).padStart(64, "0");

const caps: Record<string, any> = {};
let sessions: Record<string, { cookie: string; csrf: string }> = {};
async function call(who: string | null, opId: string, method: string, path: string, body?: unknown, hdr: Record<string, string> = {}, keep = true) {
  const h: Record<string, string> = { "content-type": "application/json", ...hdr };
  const ses = who ? sessions[who] : undefined;
  if (ses?.cookie) h.cookie = ses.cookie;
  if (ses?.csrf && method !== "GET") h["x-csrf-token"] = ses.csrf;
  const r = await (exports as any).default.fetch(new Request("http://x" + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
  const sc = r.headers.get("set-cookie"); if (sc && who) sessions[who] = { ...(sessions[who] ?? { csrf: "" }), cookie: sc.split(";")[0]! };
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* binary or empty */ }
  if (keep && !caps[opId]) caps[opId] = { id: opId, method, path, status: r.status, request: body, response: json ?? text.slice(0, 200), idempotency_key: hdr["idempotency-key"] ?? null };
  return { status: r.status, json };
}
let n = 0; const K = () => ({ "idempotency-key": `docs-example-${String(++n).padStart(4, "0")}` });
let chain: FakeChain;

beforeEach(() => { chain = new FakeChain(); setChainOverride(chain); sessions = {}; });

describe("capture", () => {
  it("drives every endpoint with realistic input and records the exchange", async () => {
    const [A, B, C] = [seed("clearing-docs-party-A"), seed("clearing-docs-party-B"), seed("clearing-docs-party-C")];
    const login = async (who: string, kp: Keypair, keep: boolean) => {
      sessions[who] = { cookie: "", csrf: "" };
      const ch = await call(who, "createChallenge", "POST", "/v1/session/challenge", { address: kp.publicKey() }, {}, keep);
      const sig = kp.sign(Buffer.from(await crypto.subtle.digest("SHA-256", enc("Stellar Signed Message:\n" + ch.json.message))));
      const v = await call(who, "verifySession", "POST", "/v1/session/verify", { address: kp.publicKey(), nonce: ch.json.nonce, signature_b64: b64(sig) }, {}, keep);
      sessions[who]!.csrf = v.json.csrf_token;
    };
    await call(null, "getHealth", "GET", "/v1/health");
    await call(null, "getConfig", "GET", "/v1/config");
    await call("A", "getSession", "GET", "/v1/session");
    await login("A", A, true); await login("B", B, false); await login("C", C, false);
    await call("A", "getSession", "GET", "/v1/session", undefined, {}, false);
    for (const k of [A, B, C]) chain.addParty(k.publicKey(), 20n);
    chain.addObligation({ id: id(1), debtor: A.publicKey(), creditor: B.publicKey(), amount: "100" });
    chain.addObligation({ id: id(2), debtor: B.publicKey(), creditor: C.publicKey(), amount: "100" });
    chain.addObligation({ id: id(3), debtor: C.publicKey(), creditor: A.publicKey(), amount: "100" });
    const org = (await call("A", "createOrg", "POST", "/v1/orgs", { name: "Acme Accounts Payable" }, K())).json.id as string;
    await call("A", "setMember", "POST", `/v1/orgs/${org}/members`, { address: B.publicKey(), role: "accountant" }, K());
    await call("A", "listMembers", "GET", `/v1/orgs/${org}/members`);
    await call("A", "createInvitation", "POST", `/v1/orgs/${org}/invitations`, { address: C.publicKey(), role: "reviewer" }, K());
    await call("A", "listInvitations", "GET", `/v1/orgs/${org}/invitations`);
    const inv = (await call("C", "listMyInvitations", "GET", "/v1/me/invitations")).json.invitations[0].id;
    await call("C", "acceptInvitation", "POST", `/v1/invitations/${inv}/accept`, {});
    const inv2 = (await call("A", "createInvitation", "POST", `/v1/orgs/${org}/invitations`, { address: seed("clearing-docs-guest").publicKey(), role: "reviewer" }, K(), false)).json.id;
    await call("A", "revokeInvitation", "DELETE", `/v1/orgs/${org}/invitations/${inv2}`);
    const guest = seed("clearing-docs-guest"); await login("G", guest, false);
    await call("A", "createInvitation", "POST", `/v1/orgs/${org}/invitations`, { address: guest.publicKey(), role: "reviewer" }, K(), false);
    const inv3 = (await call("G", "x", "GET", "/v1/me/invitations", undefined, {}, false)).json.invitations[0].id;
    await call("G", "declineInvitation", "POST", `/v1/invitations/${inv3}/decline`, {});
    await call("A", "removeMember", "DELETE", `/v1/orgs/${org}/members/${C.publicKey()}`);
    await call("C", "x", "GET", "/v1/session", undefined, {}, false);
    await call("A", "listOrgObligations", "GET", `/v1/orgs/${org}/obligations`);
    // mathematics (public)
    await call(null, "solve", "POST", "/v1/solve", { snapshot });
    await call(null, "verify", "POST", "/v1/verify", { kind: "certificate", snapshot, result });
    await call(null, "frontier", "POST", "/v1/frontier", { snapshot, party: snapshot.parties[0]!.address, caps: ["0", "100000000", "200000000", "400000000"] });
    // proposals
    const snap = await call("A", "createSnapshot", "POST", `/v1/orgs/${org}/snapshots`, { obligation_ids: [id(1), id(2), id(3)] }, K());
    const prop = await call("A", "createProposal", "POST", `/v1/orgs/${org}/proposals`, { snapshot_id: snap.json.id }, K());
    const pid = prop.json.id as string;
    await call("A", "listProposals", "GET", `/v1/orgs/${org}/proposals`);
    await call("A", "getProposal", "GET", `/v1/orgs/${org}/proposals/${pid}`);
    const pa = await call("A", "prepareAuth", "POST", `/v1/orgs/${org}/proposals/${pid}/prepare-auth`, {}, K());
    for (const r of pa.json.requests) {
      const kp = [A, B, C].find((k) => k.publicKey() === r.address)!;
      await call("A", "submitApproval", "POST", `/v1/orgs/${org}/proposals/${pid}/approvals`, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(kp.sign(Buffer.from(r.payload_sha256, "hex"))) }, K());
    }
    const ex = await call("A", "executeProposal", "POST", `/v1/orgs/${org}/proposals/${pid}/execute`, {}, K());
    chain.land(ex.json.tx_hash);
    const done = await call("A", "x", "GET", `/v1/orgs/${org}/proposals/${pid}`, undefined, {}, false);
    const batch = done.json.proposal.batch_id as string;
    await call("A", "getBundle", "GET", `/v1/orgs/${org}/proposals/${pid}/bundle`);
    await call(null, "getReceipt", "GET", `/v1/receipts/${batch}`);
    await call(null, "getTransaction", "GET", `/v1/transactions/${ex.json.tx_hash}`);
    await call(null, "listEvents", "GET", "/v1/events?limit=2");
    await call(null, "getPolicy", "GET", `/v1/policies/${A.publicKey()}`);
    await call(null, "listObligations", "GET", `/v1/obligations?party=${A.publicKey()}`);
    for (const [opId, path] of [["prepareObligation", "/v1/obligations/prepare"], ["prepareObligationAction", `/v1/obligations/${id(1)}/actions/prepare`], ["preparePolicy", "/v1/policies/prepare"]] as const) await call(null, opId, "POST", path, {});
    // networks and rooms
    const net = (await call("A", "createNetwork", "POST", `/v1/orgs/${org}/networks`, { name: "Lagos suppliers" }, K())).json.id as string;
    await call("A", "listNetworks", "GET", `/v1/orgs/${org}/networks`);
    const orgB = (await call("B", "x", "POST", "/v1/orgs", { name: "Beta Traders" }, K(), false)).json.id as string;
    await call("A", "inviteOrg", "POST", `/v1/orgs/${org}/networks/${net}/invite`, { org_id: orgB }, K());
    await call("B", "joinNetwork", "POST", `/v1/orgs/${orgB}/networks/${net}/join`, {});
    await call("A", "listNetworkObligations", "GET", `/v1/networks/${net}/obligations`);
    // a fresh proposal to show room, share and inbox
    chain.addObligation({ id: id(11), debtor: A.publicKey(), creditor: B.publicKey(), amount: "100" });
    chain.addObligation({ id: id(12), debtor: B.publicKey(), creditor: C.publicKey(), amount: "100" });
    chain.addObligation({ id: id(13), debtor: C.publicKey(), creditor: A.publicKey(), amount: "100" });
    const s2 = await call("A", "x", "POST", `/v1/orgs/${org}/snapshots`, { obligation_ids: [id(11), id(12), id(13)] }, K(), false);
    const p2 = await call("A", "x", "POST", `/v1/orgs/${org}/proposals`, { snapshot_id: s2.json.id }, K(), false);
    const pa2 = await call("A", "x", "POST", `/v1/orgs/${org}/proposals/${p2.json.id}/prepare-auth`, {}, K(), false);
    await call("A", "shareProposal", "POST", `/v1/orgs/${org}/proposals/${p2.json.id}/share`, { network_id: net }, K());
    await call("A", "getRoomProposal", "GET", `/v1/rooms/${net}/${org}/proposals/${p2.json.id}`);
    await call("B", "getInbox", "GET", "/v1/me/inbox");
    await call("B", "roomPrepareAuth", "POST", `/v1/rooms/${net}/${org}/proposals/${p2.json.id}/prepare-auth`, {});
    const mine = pa2.json.requests.find((r: any) => r.address === B.publicKey());
    await call("B", "roomSubmitApproval", "POST", `/v1/rooms/${net}/${org}/proposals/${p2.json.id}/approvals`, { address: B.publicKey(), entry_xdr: mine.entry_xdr, valid_until: mine.valid_until, signature_b64: b64(B.sign(Buffer.from(mine.payload_sha256, "hex"))) }, K());
    // mutual actions, history, financial entities, ending network membership
    chain.addObligation({ id: id(21), debtor: A.publicKey(), creditor: B.publicKey(), amount: "100" });
    const ja = await call("A", "createJointAction", "POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(21) });
    await call("A", "listMyJointActions", "GET", "/v1/me/joint-actions");
    await call("A", "listObligationJointActions", "GET", `/v1/obligations/${id(21)}/joint-actions`);
    const jb = (await call("B", "x", "GET", "/v1/me/joint-actions", undefined, {}, false)).json.actions[0];
    for (const [who, kp, req] of [["A", A, ja.json.my_request], ["B", B, jb.my_request]] as const) await call(who, "signJointAction", "POST", `/v1/joint-actions/${ja.json.id}/signatures`, { address: kp.publicKey(), entry_xdr: req.entry_xdr, valid_until: req.valid_until, signature_b64: b64(kp.sign(Buffer.from(req.payload_sha256, "hex"))) });
    await call(null, "getObligationHistory", "GET", `/v1/obligations/${id(21)}/history`);
    await call("A", "addEntity", "POST", `/v1/orgs/${org}/entities`, { address: B.publicKey(), label: "Treasury account" }, K());
    await call("B", "listMyEntityRequests", "GET", "/v1/me/entity-requests");
    await call("B", "acceptEntity", "POST", `/v1/orgs/${org}/entities/me/accept`, {});
    await call("A", "listEntities", "GET", `/v1/orgs/${org}/entities`);
    await call("A", "x", "POST", `/v1/orgs/${org}/entities`, { address: guest.publicKey(), label: "Guest" }, K(), false);
    await call("G", "declineEntity", "POST", `/v1/orgs/${org}/entities/me/decline`, {});
    await call("A", "revokeEntity", "DELETE", `/v1/orgs/${org}/entities/${B.publicKey()}`);
    await call("A", "removeNetworkOrg", "POST", `/v1/orgs/${org}/networks/${net}/remove`, { org_id: orgB });
    await call("A", "x", "POST", `/v1/orgs/${org}/networks/${net}/invite`, { org_id: orgB }, K(), false);
    await call("B", "x", "POST", `/v1/orgs/${orgB}/networks/${net}/join`, {}, {}, false);
    await call("B", "leaveNetwork", "POST", `/v1/orgs/${orgB}/networks/${net}/leave`, {});
    await call("A", "refreshCsrf", "POST", "/v1/session/csrf", {});
    await call("A", "logout", "POST", "/v1/session/logout", {});
    const missing = ENDPOINTS.map((e) => e.id).filter((x) => !caps[x]);
    expect(missing).toEqual([]);
    for (const k of Object.keys(caps)) console.log("@@CAP@@" + JSON.stringify(caps[k]));
  });
});
