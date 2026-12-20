// Stale/superseded authorization attempts against the expired proposal, from the owning org's authenticated session (genuine Varial session).
const ve = require("./varial-e2e.cjs"); const fs = require("fs");
(async () => {
  const { V, p } = await ve.session(0); const es = JSON.parse(fs.readFileSync(ve.S + "edge-state.json", "utf8"));
  await p.goto(ve.base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000);
  const out = await p.evaluate(async ({ api, oldId, newId }) => {
    const sess = await (await fetch(api + "/v1/session", { credentials: "include" })).json();
    const org = (sess.orgs && sess.orgs[0]?.id) || null;
    const csrf = (await (await fetch(api + "/v1/session/csrf", { method: "POST", credentials: "include" })).json()).csrf_token;
    const res = { org }; const post = async (id, path, body) => { const r = await fetch(api + `/v1/orgs/${org}/proposals/${id}/${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": "stale-" + id + path + Date.now() }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); return { http: r.status, code: j.error?.code ?? null, message: String(j.error?.message ?? "").slice(0, 140) }; };
    for (const path of ["prepare-auth", "approvals", "execute"]) res["old_" + path] = await post(oldId, path, path === "approvals" ? { signed_auth_entries: [] } : {});
    const g = await (await fetch(api + `/v1/orgs/${org}/proposals/${newId}`, { credentials: "include" })).json().catch(() => ({}));
    res.new_status = g.status ?? g.proposal?.status ?? null; res.new_tx = g.tx_hash ?? g.proposal?.tx_hash ?? null;
    const o = await (await fetch(api + `/v1/orgs/${org}/proposals/${oldId}`, { credentials: "include" })).json().catch(() => ({})); res.old_status = o.status ?? o.proposal?.status ?? null;
    return res; }, { api: ve.base, oldId: es.url.split("/").pop(), newId: es.new_url.split("/").pop() });
  console.log("STALE " + JSON.stringify(out)); es.results.stale_attempts = out; fs.writeFileSync(ve.S + "edge-state.json", JSON.stringify(es, null, 1));
  await V.ctx.close(); process.exit(0);
})().catch((e) => { console.log("FAIL " + e.message); process.exit(1); });
