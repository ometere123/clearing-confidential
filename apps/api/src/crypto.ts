const b64 = {
  enc: (u: Uint8Array) => btoa(String.fromCharCode(...u)),
  dec: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};
export { b64 };

export async function sha256(data: string | Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));
}
export const hex = (u: Uint8Array) => [...u].map((x) => x.toString(16).padStart(2, "0")).join("");
export const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

async function key(b64Key: string | undefined): Promise<CryptoKey> {
  if (!b64Key) throw new Error("AUTH_ENC_KEY not configured");
  const raw = b64.dec(b64Key);
  if (raw.length !== 32) throw new Error("AUTH_ENC_KEY must be 32 bytes (base64)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
/** AES-256-GCM envelope; `aad` binds the ciphertext to its row so it cannot be replayed under another (org, proposal, address). */
export async function seal(b64Key: string | undefined, aad: string, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, await key(b64Key), new TextEncoder().encode(plaintext)));
  return `v1.${b64.enc(iv)}.${b64.enc(ct)}`;
}
export async function open(b64Key: string | undefined, aad: string, envelope: string): Promise<string> {
  const [v, iv, ct] = envelope.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("bad envelope");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64.dec(iv), additionalData: new TextEncoder().encode(aad) }, await key(b64Key), b64.dec(ct));
  return new TextDecoder().decode(pt);
}
