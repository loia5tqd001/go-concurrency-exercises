import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseGoTrace } from "../src/runner/traceParser.ts";

test("parseGoTrace handles empty, short, and bad headers without throwing", () => {
  const empty = parseGoTrace(new Uint8Array());
  assert.equal(empty.summary.truncated, true);
  assert.equal(empty.goroutines.length, 0);

  const short = parseGoTrace(new Uint8Array([1, 2, 3]));
  assert.equal(short.summary.truncated, true);

  const bad = parseGoTrace(new TextEncoder().encode("not a go trace!!"));
  assert.equal(bad.summary.truncated, true);
  assert.match(bad.summary.warning ?? "", /Unsupported trace header/);
});

test("parseGoTrace handles truncated mid-batch streams gracefully", () => {
  const header = new TextEncoder().encode("go 1.25 trace\0\0\0");
  // EvEventBatch (1), gen=1, m=1, ts=100, size=50, but only 3 bytes follow.
  const partial = new Uint8Array([...header, 1, 1, 1, 100, 50, 14, 1, 2]);
  const parsed = parseGoTrace(partial);
  assert.equal(parsed.summary.truncated, true);
  assert.match(parsed.summary.warning ?? "", /mid-batch/i);
});

test("parseGoTrace decodes a real Go 1.25 test trace with spans and wait reasons", (t) => {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
  } catch {
    t.skip("go binary not available");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "gce-trace-test-"));
  try {
    writeFileSync(join(dir, "go.mod"), "module tracecheck\ngo 1.25.6\n");
    writeFileSync(
      join(dir, "main_test.go"),
      [
        "package main",
        'import ("sync"; "testing"; "time")',
        "func TestDemo(t *testing.T) {",
        "  ch := make(chan int)",
        "  var wg sync.WaitGroup",
        "  wg.Add(1)",
        "  go func() { defer wg.Done(); time.Sleep(5 * time.Millisecond); ch <- 7 }()",
        "  <-ch",
        "  wg.Wait()",
        "}",
      ].join("\n") + "\n",
    );
    execFileSync("go", ["test", "-trace=trace.out", "."], { cwd: dir, stdio: "ignore" });
    const bytes = new Uint8Array(readFileSync(join(dir, "trace.out")));
    const parsed = parseGoTrace(bytes);
    assert.equal(parsed.summary.truncated, false);
    assert.equal(parsed.summary.version, "go 1.25 trace");
    assert.ok(parsed.summary.durationMs > 1, `expected >1ms trace duration, got ${parsed.summary.durationMs}`);
    assert.ok(parsed.goroutines.some((g) => g.name.includes("TestDemo") && !g.isRuntime));
    assert.ok(parsed.summary.topBlockReasons.length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
