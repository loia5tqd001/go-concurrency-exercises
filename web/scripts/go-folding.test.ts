import { test } from "node:test";
import assert from "node:assert/strict";
import { computeGoFoldRanges, leadingHeader } from "../src/goFolding.ts";

test("leadingHeader detects long leading // comments above package main", () => {
  const longDoc = Array.from({ length: 12 }, (_, i) => `// line ${i + 1}`).join("\n") + "\n\npackage main\nfunc main() {}\n";
  assert.deepEqual(leadingHeader(longDoc), { start: 1, end: 12 });

  const shortDoc = "// short\n// doc\npackage main\n";
  assert.equal(leadingHeader(shortDoc), null);

  const midFileComment = "package main\n" + Array.from({ length: 12 }, () => "// mid").join("\n");
  assert.equal(leadingHeader(midFileComment), null);
});

test("computeGoFoldRanges folds comments and braces while ignoring braces inside strings", () => {
  const src = [
    "// header 1",
    "// header 2",
    "package main",
    "",
    "import (",
    '\t"fmt"',
    '\t"sync"',
    ")",
    "",
    "func f() {",
    '\t_ = "{"',
    "\t_ = `}",
    "still raw {",
    "`",
    '\tfmt.Println("ok")',
    "}",
  ].join("\n");

  const ranges = computeGoFoldRanges(src);
  assert.deepEqual(ranges, [
    { start: 1, end: 2, kind: "comment" },
    { start: 5, end: 8, kind: "region" },
    { start: 10, end: 16, kind: "region" },
  ]);
});
