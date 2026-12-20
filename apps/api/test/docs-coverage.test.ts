import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { ENDPOINTS, ERROR_CODES, TAGS } from "../src/api-spec";
import { ApiError } from "../src/errors";
import snapshot from "../../web/content/fixtures/flagship-snapshot.json";
import result from "../../web/content/fixtures/flagship-result.json";

const app = createApp();
const mounted = app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`);

describe("API documentation is coupled to the implementation", () => {
  it("every mounted route is documented and every documented route is mounted", () => {
    const documented = ENDPOINTS.map((e) => `${e.method} ${e.path}`);
    expect([...new Set(mounted)].filter((m) => !documented.includes(m) && !m.startsWith("OPTIONS"))).toEqual([]);
    expect(documented.filter((d) => !mounted.includes(d))).toEqual([]);
    expect(new Set(documented).size).toBe(documented.length);
    expect(new Set(ENDPOINTS.map((e) => e.id)).size).toBe(ENDPOINTS.length);
  });
  it("every endpoint has the mandatory reference fields and a known tag", () => {
    for (const e of ENDPOINTS) {
      expect(TAGS[e.tag], e.id).toBeTruthy();
      expect(e.summary && e.description && e.effects && e.retry && e.security, e.id).toBeTruthy();
      expect(e.response.length > 0 || e.notImplemented, e.id).toBe(true);
      for (const p of e.path.match(/:\w+/g) ?? []) expect(e.pathParams?.[p.slice(1)], `${e.id} ${p}`).toBeTruthy();
      if (e.idempotency === "required") expect(e.body, e.id).toBeTruthy();
      for (const r of e.related) expect(ENDPOINTS.some((x) => x.id === r), `${e.id}→${r}`).toBe(true);
    }
  });
  it("request examples validate against the real server schema (placeholders excepted)", () => {
    const fx: Record<string, unknown> = { "@fixture:flagship-snapshot": snapshot, "@fixture:flagship-result": result };
    const sub = (v: any): any => (typeof v === "string" && fx[v] ? fx[v] : Array.isArray(v) ? v.map(sub) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v);
    for (const e of ENDPOINTS.filter((x) => x.body)) {
      const ex = sub(e.bodyExample);
      const r = e.body!.safeParse(ex);
      const placeholder = JSON.stringify(ex).match(/<|…|snap_|org_|net_/);
      if (!placeholder) expect(r.success, `${e.id}: ${r.success ? "" : JSON.stringify(r.error.issues)}`).toBe(true);
    }
  });
  it("documented error table matches the server's ApiError status mapping", () => {
    for (const [code, status] of ERROR_CODES) if (code !== "RATE_LIMITED" || true) expect(new ApiError(code as any, "x").status, code).toBe(status);
  });
});
