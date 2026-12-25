import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdownCore, stripHomePreamble, stripLeadingSpoiler, type DocContext } from "../src/markdownCore.ts";

const OPTS = {
  hasExercise: (id: string) => id === "06-fan-out-fan-in" || id === "08-pipeline",
  repoUrl: "https://github.com/loia5tqd001/go-concurrency-exercises",
  commit: "deadbeef",
};

const CTX: DocContext = {
  dir: "/06-fan-out-fan-in/",
  exerciseId: "06-fan-out-fan-in",
  files: ["main.go", "mockimageprocessor.go", "check_test.go"],
};

test("auto-links exact file spans and single-match globs without nesting links or headings", () => {
  const md = [
    "# Check `main.go` heading",
    "",
    "Edit `main.go`, read `mock*.go`, or compare [explicit `main.go`](./main.go) and `08-pipeline/main.go`.",
    "",
    "Ignore unknown `other.go` and ambiguous `*.go`.",
  ].join("\n");

  const html = renderMarkdownCore(md, CTX, OPTS);
  assert.doesNotMatch(html, /<h1[^>]*>.*<a /);
  assert.match(html, /Edit <a href="#" class="file-ref" data-file="main\.go"[^>]*><code>main\.go<\/code><\/a>/);
  assert.match(html, /read <a href="#" class="file-ref" data-file="mockimageprocessor\.go"[^>]*><code>mock\*\.go<\/code><\/a>/);
  assert.match(html, /compare <a href="#" data-file="main\.go">explicit <code>main\.go<\/code><\/a>/);
  assert.doesNotMatch(html, /<a [^>]*>[^<]*<a /);
  assert.match(html, /and <code>08-pipeline\/main\.go<\/code>/);
  assert.match(html, /Ignore unknown <code>other\.go<\/code> and ambiguous <code>\*\.go<\/code>/);
});

test("stripLeadingSpoiler drops only the spoiler blockquote after the title", () => {
  const md = [
    "# Fan-Out, Fan-In — Suggested Solutions",
    "",
    "> **Spoiler warning.** This file contains full worked solutions.",
    "> Try solving it yourself first.",
    "",
    "## The problem",
    "",
    "> Keep this note.",
  ].join("\n");

  const out = stripLeadingSpoiler(md);
  assert.match(out, /^# Fan-Out, Fan-In — Suggested Solutions\n\n## The problem\n\n> Keep this note\.$/);
  assert.doesNotMatch(out, /Spoiler warning/);
});

test("stripHomePreamble removes everything up to WEB:HOME-START", () => {
  const md = "# Title\n\n## How to take this challenge\n\n1. Do stuff.\n\n<!-- WEB:HOME-START -->\n## Overview\n\nTable";
  assert.equal(stripHomePreamble(md), "## Overview\n\nTable");
  assert.equal(stripHomePreamble("## Overview"), "## Overview");
});

test("banded Go fences highlight synchronously and keep data-src newlines for copy", () => {
  const md = "```go {2}\nfunc add(a, b int) int {\n\treturn a + b\n}\n```";
  const html = renderMarkdownCore(md, CTX, OPTS);
  assert.match(html, /data-src="func add\(a, b int\) int \{\n\treturn a \+ b\n\}"/);
  assert.match(html, /<span class="md-line hl">.*<span class="tok-kw">return<\/span> a \+ b<\/span>/);
  assert.match(html, /<span class="tok-kw">func<\/span>/);
  assert.match(html, /<span class="tok-type">int<\/span>/);
});
