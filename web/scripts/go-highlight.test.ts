import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { highlightGoHTML } from "../src/goHighlight.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]!);
}

test("highlightGoHTML classifies Go constructs and ignores selector names", () => {
  const src = [
    "// line comment",
    "/* multi",
    "   line */",
    "func f(s string, n int) bool {",
    '\tx := "hello \\"world\\""',
    "\tr := `raw\nstring`",
    "\tch := 'a'",
    "\tnum := 0x1_0 + 3.14e-2 + 2i",
    "\ts.close()",
    "\tx.string = close(ch)",
    "\treturn true && num > 0",
    "}",
  ].join("\n");

  const html = highlightGoHTML(src);
  assert.equal(plainText(html), src);
  assert.match(html, /<span class="tok-com">\/\/ line comment<\/span>/);
  assert.match(html, /<span class="tok-com">\/\* multi\n   line \*\/<\/span>/);
  assert.match(html, /<span class="tok-kw">func<\/span>/);
  assert.match(html, /<span class="tok-type">string<\/span>/);
  assert.match(html, /<span class="tok-type">int<\/span>/);
  assert.match(html, /<span class="tok-type">bool<\/span>/);
  assert.match(html, /<span class="tok-str">&quot;hello \\&quot;world\\&quot;&quot;<\/span>/);
  assert.match(html, /<span class="tok-str">`raw\nstring`<\/span>/);
  assert.match(html, /<span class="tok-str">&#39;a&#39;<\/span>/);
  assert.match(html, /<span class="tok-num">0x1_0<\/span>/);
  assert.match(html, /<span class="tok-num">3\.14e-2<\/span>/);
  assert.match(html, /<span class="tok-num">2i<\/span>/);
  assert.match(html, /s\.close\(\)/);
  assert.match(html, /x\.string = <span class="tok-fn">close<\/span>/);
  assert.match(html, /<span class="tok-kw">return<\/span> <span class="tok-kw">true<\/span>/);
});

test("highlightGoHTML preserves every Go fence in repo Markdown verbatim", () => {
  const files: string[] = [];
  for (const name of readdirSync(root)) {
    if (!/^\d/.test(name)) continue;
    const p = join(root, name, "README.md");
    try {
      if (statSync(p).isFile()) files.push(p);
    } catch {
      // ignore
    }
  }
  const solDir = join(root, "solutions");
  for (const name of readdirSync(solDir)) {
    if (name.endsWith(".md")) files.push(join(solDir, name));
  }

  let count = 0;
  for (const file of files) {
    const md = readFileSync(file, "utf8");
    const re = /```go[^\n]*\n([\s\S]*?)```/g;
    for (let m = re.exec(md); m; m = re.exec(md)) {
      const src = m[1]!;
      assert.equal(plainText(highlightGoHTML(src)), src, `mismatch in ${file}`);
      count++;
    }
  }
  assert.ok(count > 100, `expected >100 Go fences, checked ${count}`);
});
