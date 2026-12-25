// Zero-backend code sharing via URL hash (#code=v1:...).
// Uses deflate-raw through CompressionStream when available and falls back to
// plain base64url (v0:). Malformed or oversized payloads return null safely.

const MAX_CODE_BYTES = 256 << 10;
const HASH_PREFIX = "#code=";

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(padded);
    if (binary.length > MAX_CODE_BYTES) return null;
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const writing = writer.write(bytes as BufferSource).then(() => writer.close());
  const out = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  await writing;
  return out;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  // Swallow writer rejections so corrupt streams surface once from the reader.
  const writing = writer
    .write(bytes as BufferSource)
    .then(() => writer.close())
    .catch(() => {});
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_CODE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    await writing;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function encodeSharedCode(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(code);
  if (bytes.byteLength > MAX_CODE_BYTES) {
    throw new Error("code exceeds 256 KB share limit");
  }
  if (typeof CompressionStream !== "undefined") {
    try {
      const compressed = await deflateRaw(bytes);
      return `${HASH_PREFIX}v1:${toBase64Url(compressed)}`;
    } catch {
      // Fall back to raw base64url when CompressionStream is unavailable.
    }
  }
  return `${HASH_PREFIX}v0:${toBase64Url(bytes)}`;
}

export async function decodeSharedCode(hash: string): Promise<string | null> {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const payload = hash.slice(HASH_PREFIX.length);
  if (payload.startsWith("v1:")) {
    if (typeof DecompressionStream === "undefined") return null;
    const raw = fromBase64Url(payload.slice(3));
    if (!raw) return null;
    try {
      const inflated = await inflateRaw(raw);
      if (!inflated) return null;
      return new TextDecoder("utf-8", { fatal: true }).decode(inflated);
    } catch {
      return null;
    }
  }
  if (payload.startsWith("v0:")) {
    const raw = fromBase64Url(payload.slice(3));
    if (!raw) return null;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return null;
    }
  }
  return null;
}

export function hasSharedCodeHash(hash: string): boolean {
  return hash.startsWith(HASH_PREFIX);
}
