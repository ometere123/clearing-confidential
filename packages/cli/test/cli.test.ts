import { describe, it, expect, vi } from "vitest";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/main";
import { fixtureToSnapshot, loadReferenceCases } from "@clearing-confidential/fixtures";

const dir = mkdtempSync(join(tmpdir(), "clr-"));
const capture = async (args: string[]) => { const lines: string[] = []; const l = vi.spyOn(console, "log").mockImplementation((...a) => void lines.push(a.join(" "))); const t = vi.spyOn(console, "table").mockImplementation(() => {}); try { return { code: await run(args), out: lines.join("\n") }; } finally { l.mockRestore(); t.mockRestore(); } };

describe("clearing CLI", () => {
  it("solve → verify-certificate round trip, and a tampered certificate exits 1", async () => {
    const snap = fixtureToSnapshot(loadReferenceCases()[0]!);
    const sp = join(dir, "s.json"); writeFileSync(sp, JSON.stringify(snap));
    const s = await capture(["solve", sp]);
    expect(s.code).toBe(0);
    const result = JSON.parse(s.out).result;
    const rp = join(dir, "r.json"); writeFileSync(rp, JSON.stringify(result));
    expect((await capture(["verify-certificate", sp, rp])).code).toBe(0);
    result.D = String(BigInt(result.D) + 1n); writeFileSync(rp, JSON.stringify(result));
    expect((await capture(["verify-certificate", sp, rp])).code).toBe(1);
  });
  it("demo verifies all 12 fixtures", async () => { expect((await capture(["demo"])).code).toBe(0); });
  it("usage errors exit 2; csv import reports bad rows", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await capture(["solve"])).code).toBe(2);
    expect((await capture(["nonsense"])).code).toBe(2);
    const p = join(dir, "x.csv"); writeFileSync(p, "ref,debtor,creditor,amount\nx,bad,bad,1\n");
    expect((await capture(["import-csv", p])).code).toBe(1);
    expect((await capture(["inspect-confidential-round"])).code).toBe(2);
  });
});
