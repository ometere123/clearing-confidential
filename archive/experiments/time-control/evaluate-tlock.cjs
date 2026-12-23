const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { Buffer } = require("buffer");
const tlock = require("tlock-js");

function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request, init = {}) => {
    const url = typeof request === "string" ? request : request.url;
    const method = init.method ?? request.method ?? "GET";
    const headers = new Headers(init.headers ?? request.headers ?? {});
    const args = ["--silent", "--show-error", "--max-time", "30", "--request", method, "--output", "-", "--write-out", "\n__CC_HTTP_STATUS__%{http_code}"];
    headers.forEach((value, name) => args.push("--header", `${name}: ${value}`));
    const body = init.body ?? (request instanceof Request ? await request.arrayBuffer() : undefined);
    if (body !== undefined && body !== null) args.push("--data-binary", "@-");
    args.push(url);
    const input = body === undefined || body === null ? undefined : Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
    const output = execFileSync("curl", args, { input, maxBuffer: 16 * 1024 * 1024, encoding: "buffer" });
    const marker = Buffer.from("\n__CC_HTTP_STATUS__");
    const split = output.lastIndexOf(marker);
    if (split < 0) throw new TypeError("HTTP response has no status marker");
    const status = Number(output.subarray(split + marker.length).toString("ascii"));
    return new Response(output.subarray(0, split), { status, headers: { "content-type": "application/json" } });
  };
}

async function main() {
  installProxyAwareFetch();
  const client = tlock.mainnetClient();
  const chain = client.chain();
  const info = await chain.info();
  const latest = await client.latest();
  const targetRound = latest.round + 2;
  const payload = Buffer.from("Clearing Confidential synthetic public timed-release experiment; no financial data.");
  const encryptStart = Date.now();
  const ciphertext = await tlock.timelockEncrypt(targetRound, payload, client);
  const encryptMs = Date.now() - encryptStart;

  const earlyStart = Date.now();
  let earlyRejected = false;
  let earlyError = "";
  try {
    await tlock.timelockDecrypt(ciphertext, client);
  } catch (error) {
    earlyRejected = true;
    earlyError = String(error.message).slice(0, 160);
  }
  const earlyCheckMs = Date.now() - earlyStart;
  if (!earlyRejected) throw new Error("Expected the future-round ciphertext to reject early decryption");

  const targetTime = tlock.roundTime(info, targetRound);
  while (Date.now() < targetTime + 1000) await new Promise((resolve) => setTimeout(resolve, Math.min(250, targetTime + 1000 - Date.now())));

  const originalLog = console.log;
  console.log = () => {}; // tlock-js logs the public drand beacon during decryption.
  let plaintext;
  const decryptStart = Date.now();
  try {
    plaintext = await tlock.timelockDecrypt(ciphertext, client);
  } finally {
    console.log = originalLog;
  }
  const postRoundDecryptMs = Date.now() - decryptStart;
  if (!plaintext.equals(payload)) throw new Error("Post-round plaintext does not match the synthetic payload");

  process.stdout.write(`${JSON.stringify({
    experiment: "synthetic drand tlock public release; not confidential financial data",
    chainHash: info.hash,
    schemeID: info.schemeID,
    periodSeconds: info.period,
    targetRound,
    estimatedRoundTime: new Date(targetTime).toISOString(),
    encryptMs,
    earlyRejected,
    earlyError,
    earlyCheckMs,
    postRoundDecryptMs,
    plaintextRecovered: true,
    ciphertextBytes: Buffer.byteLength(ciphertext),
    plaintextSha256: createHash("sha256").update(plaintext).digest("hex"),
  }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
