import { execFileSync } from "node:child_process";

const DEFAULT_PROXY_RESPONSE_LIMIT_BYTES = 16 * 1024 * 1024;
export const CRS_PROXY_RESPONSE_LIMIT_BYTES = 64 * 1024 * 1024;

/** Node's built-in fetch does not use the task/runtime HTTPS_PROXY in every supported version. */
export function installProxyAwareFetch(options: { maxResponseBytes?: number } = {}) {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_PROXY_RESPONSE_LIMIT_BYTES;
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1) {
    throw new RangeError("proxy response limit must be a positive safe integer");
  }
  globalThis.fetch = async (request: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof request === "string" ? request : request instanceof URL ? request.toString() : request.url;
    const method = init.method ?? (request instanceof Request ? request.method : "GET");
    const headers = new Headers(init.headers ?? (request instanceof Request ? request.headers : undefined));
    const args = ["--silent", "--show-error", "--max-time", "45", "--request", method, "--output", "-", "--write-out", "\n__CCC_HTTP_STATUS__%{http_code}"];
    headers.forEach((value, name) => args.push("--header", `${name}: ${value}`));
    const body = init.body ?? (request instanceof Request ? await request.arrayBuffer() : undefined);
    if (body !== undefined && body !== null) args.push("--data-binary", "@-");
    args.push(url);
    const input = body === undefined || body === null
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body)
        : body instanceof ArrayBuffer
          ? Buffer.from(new Uint8Array(body))
          : ArrayBuffer.isView(body)
            ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
            : body instanceof Blob
              ? Buffer.from(await body.arrayBuffer())
              : body instanceof URLSearchParams
                ? Buffer.from(body.toString())
                : undefined;
    if (body !== undefined && body !== null && input === undefined) throw new TypeError("unsupported proxied HTTP request body type");
    // The CRS verifiers explicitly opt into 64 MiB for the 32 MiB ranged G1
    // file; ordinary CLI callers retain the smaller default.
    const output = execFileSync("curl", args, { input, maxBuffer: maxResponseBytes, encoding: "buffer" });
    const marker = Buffer.from("\n__CCC_HTTP_STATUS__");
    const at = output.lastIndexOf(marker);
    if (at < 0) throw new TypeError("proxied HTTP request returned no status code");
    const status = Number(output.subarray(at + marker.length).toString("ascii"));
    return new Response(output.subarray(0, at), { status, headers: { "content-type": "application/json" } });
  };
}
