import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSharedCode, encodeSharedCode, hasSharedCodeHash } from "../src/share.ts";

test("encodeSharedCode and decodeSharedCode round-trip ASCII and Unicode Go code", async () => {
  const sample = `package main\n\n// hello 世界\nfunc main() {\n\tprintln("ok → done")\n}\n`;
  const hash = await encodeSharedCode(sample);
  assert.equal(hasSharedCodeHash(hash), true);
  assert.match(hash, /^#code=v[01]:/);
  assert.equal(await decodeSharedCode(hash), sample);
});

test("decodeSharedCode rejects malformed and unrelated hashes safely", async () => {
  assert.equal(hasSharedCodeHash("#overview"), false);
  assert.equal(await decodeSharedCode("#overview"), null);
  assert.equal(await decodeSharedCode("#code=v9:abc"), null);
  assert.equal(await decodeSharedCode("#code=v1:!!!not-base64!!!"), null);
  assert.equal(await decodeSharedCode("#code=v0:%%%"), null);
  assert.equal(await decodeSharedCode("#code=v1:eJzT0yMA"), null);
});
