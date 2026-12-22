import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from "../src/proxy-fetch";

describe("proxy-aware fetch", () => {
  const originalFetch = globalThis.fetch;
  const originalPath = process.env.PATH;
  const originalHttpsProxy = process.env.HTTPS_PROXY;
  const originalLowerProxy = process.env.https_proxy;
  let fakeBin: string | undefined;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env.PATH = originalPath;
    if (originalHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = originalHttpsProxy;
    if (originalLowerProxy === undefined) delete process.env.https_proxy;
    else process.env.https_proxy = originalLowerProxy;
    if (fakeBin) rmSync(fakeBin, { recursive: true, force: true });
    fakeBin = undefined;
  });

  it("accepts the 32 MiB ranged CRS response used by the 2^20 profile", async () => {
    fakeBin = mkdtempSync(path.join(tmpdir(), "cc-proxy-fetch-"));
    const fakeCurl = path.join(fakeBin, "curl");
    writeFileSync(fakeCurl, "#!/bin/sh\n/usr/bin/head -c 33554432 /dev/zero\nprintf '\\n__CCC_HTTP_STATUS__206'\n", { mode: 0o700 });
    chmodSync(fakeCurl, 0o700);
    process.env.PATH = `${fakeBin}${path.delimiter}${originalPath ?? ""}`;
    process.env.HTTPS_PROXY = "http://127.0.0.1:1";
    delete process.env.https_proxy;

    expect(CRS_PROXY_RESPONSE_LIMIT_BYTES).toBeGreaterThan(32 * 1024 * 1024);
    installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
    const response = await fetch("https://crs.example.invalid/g1_compressed.dat", {
      headers: { range: "bytes=0-33554431" },
    });
    expect(response.status).toBe(206);
    expect((await response.arrayBuffer()).byteLength).toBe(32 * 1024 * 1024);
  });
});
