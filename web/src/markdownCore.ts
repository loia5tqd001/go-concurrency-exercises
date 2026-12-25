// Pure Markdown renderer and helpers shared by the browser app and Node tests.
import { Marked } from "marked";
import { highlightGoHTML } from "./goHighlight.ts";
import { diagramHash } from "./viz/engine/diagramHash.ts";

export interface DocContext {
  // dir is the document's folder in the repository, e.g. "/" for the root
  // README, "/38-settle-once/" or "/solutions/".
  dir: string;
  // exerciseId and files identify the exercise open beside the document.
  exerciseId?: string;
  files?: string[];
}

export interface MarkdownOptions {
  hasExercise: (id: string) => boolean;
  repoUrl: string;
  commit: string;
}

const HOME_START = "<!-- WEB:HOME-START -->";

export const escapeHTML = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// slug follows GitHub's heading anchors, so "#the-bug" links keep working.
// GitHub slugs the rendered heading, so this takes rendered inline HTML and
// removes the markup first - otherwise the "_" of an emphasised word survives
// into the anchor and the link misses. Entities are decoded because the
// renderer escapes "&" and "'" before we ever see them.
const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

function slug(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => entities[e]!)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function rewriteLink(href: string, ctx: DocContext, opts: MarkdownOptions): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) {
    return `href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer"`;
  }
  if (href.startsWith("#")) return `href="${escapeHTML(href)}"`;

  const url = new URL(href, `https://repo${ctx.dir}`);
  const parts = url.pathname.split("/").filter(Boolean);
  const [first, second] = parts;

  if (first && opts.hasExercise(first) && (!second || second === "README.md")) {
    return `href="/${first}${url.hash}" data-route`;
  }
  if (first === "solutions" && second?.endsWith(".md") && opts.hasExercise(second.slice(0, -3))) {
    return `href="/${second.slice(0, -3)}/solution" data-route`;
  }
  if (first && first === ctx.exerciseId && second && ctx.files?.includes(second)) {
    return `href="#" data-file="${escapeHTML(second)}"`;
  }
  const gh = `${opts.repoUrl}/blob/${opts.commit}${url.pathname}${url.hash}`;
  return `href="${escapeHTML(gh)}" target="_blank" rel="noopener noreferrer"`;
}

// matchExerciseFile matches an inline code span against the open exercise's files.
// Only exact file names (or single-file globs like mock*.go, or <exercise>/<file>) match.
export function matchExerciseFile(text: string, ctx: DocContext): string | null {
  const files = ctx.files;
  if (!files || files.length === 0) return null;
  let candidate = text.trim();
  if (candidate.startsWith("./")) candidate = candidate.slice(2);
  if (ctx.exerciseId && candidate.startsWith(`${ctx.exerciseId}/`)) {
    candidate = candidate.slice(ctx.exerciseId.length + 1);
  }
  if (files.includes(candidate)) return candidate;
  if (candidate.includes("*") && !candidate.includes("/")) {
    const escaped = candidate.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
    const re = new RegExp(`^${escaped}$`);
    const matches = files.filter((f) => re.test(f));
    if (matches.length === 1) return matches[0]!;
  }
  return null;
}

// stripLeadingSpoiler removes the leading "> **Spoiler warning.**" blockquote
// from a solution doc after the learner has already clicked "Show the solution".
export function stripLeadingSpoiler(md: string): string {
  const tokens = new Marked({ gfm: true }).lexer(md);
  let i = 0;
  while (i < tokens.length && tokens[i]!.type === "space") i++;
  const first = tokens[i] as { type: string; depth?: number } | undefined;
  if (first?.type === "heading" && first.depth === 1) {
    i++;
    while (i < tokens.length && tokens[i]!.type === "space") i++;
  }
  const tok = tokens[i];
  if (tok && tok.type === "blockquote" && /spoiler warning/i.test(tok.raw)) {
    const idx = md.indexOf(tok.raw);
    if (idx >= 0) {
      return (md.slice(0, idx) + md.slice(idx + tok.raw.length)).replace(/\n{3,}/g, "\n\n");
    }
  }
  return md;
}

// stripHomePreamble drops the clone-mode title and "How to take this challenge"
// section on the web home page, where the Hero card already explains how to play.
export function stripHomePreamble(md: string): string {
  const idx = md.indexOf(HOME_START);
  if (idx < 0) return md;
  return md.slice(idx + HOME_START.length).replace(/^\s+/, "");
}

export function renderMarkdownCore(src: string, ctx: DocContext, opts: MarkdownOptions): string {
  const seen = new Map<string, number>();
  const md = new Marked({ gfm: true });
  let inLink = 0;
  let inHeading = 0;

  md.use({
    renderer: {
      heading({ tokens, depth }) {
        inHeading++;
        let inline = "";
        try {
          inline = this.parser.parseInline(tokens);
        } finally {
          inHeading--;
        }
        let id = slug(inline);
        const n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        if (n > 0) id += `-${n}`;
        return `<h${depth} id="${escapeHTML(id)}">${inline}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        inLink++;
        let body = "";
        try {
          body = this.parser.parseInline(tokens);
        } finally {
          inLink--;
        }
        const t = title ? ` title="${escapeHTML(title)}"` : "";
        return `<a ${rewriteLink(href, ctx, opts)}${t}>${body}</a>`;
      },
      codespan({ text }) {
        if (inLink === 0 && inHeading === 0) {
          const file = matchExerciseFile(text, ctx);
          if (file !== null) {
            return `<a href="#" class="file-ref" data-file="${escapeHTML(file)}" title="Open ${escapeHTML(file)} in editor"><code>${escapeHTML(text)}</code></a>`;
          }
        }
        return `<code>${escapeHTML(text)}</code>`;
      },
      code({ text, lang }) {
        // A fence may name the lines that carry the idea: ```go {6,12,23}.
        // The numbers are 1-based and count from the first line of the block.
        // Go highlighting and line banding run synchronously here so the docs
        // paint cleanly on frame 1 with zero async colorize flash.
        const [l = "", ...rest] = (lang ?? "").trim().split(/\s+/);
        const hl = fenceLines(rest.join(" "));
        const attr = hl.length ? ` data-hl="${hl.join(",")}"` : "";
        // wrapCodeLines omits newlines between block-level .md-line spans, so
        // store the original source for the Copy button when lines are banded.
        const srcAttr = hl.length ? ` data-src="${escapeHTML(text)}"` : "";
        // A plain fence is the hand-drawn diagram, not a code sample. Its
        // normalized hash lets the visualisation door mount on the exact
        // fence a spec pinned (artist review section 2.6).
        const diagram = l === "" || l === "text" ? ` data-diagram="${diagramHash(text)}"` : "";
        const rawBody = l === "go" ? highlightGoHTML(text) : escapeHTML(text);
        const body = hl.length ? wrapCodeLines(rawBody, new Set(hl)) : rawBody;
        // The wrapper is the copy button's positioning frame: the pre itself
        // scrolls sideways, so a button inside it would leave the view with
        // the code.
        return `<div class="md-code-wrap"><pre class="md-code"${diagram}><code data-lang="${escapeHTML(l)}"${attr}${srcAttr}>${body}</code></pre><button class="md-copy" type="button">Copy</button></div>\n`;
      },
    },
  });
  return md.parse(src, { async: false });
}

// fenceLines reads the {…} that follows a fence's language. It accepts single
// lines and ranges, separated by commas or spaces: {6}, {6,12,23}, {6,12-14}.
function fenceLines(rest: string): number[] {
  const spec = rest.match(/\{([^}]*)\}/)?.[1];
  if (!spec) return [];
  const lines = new Set<number>();
  for (const part of spec.split(/[,\s]+/)) {
    const range = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!range) continue;
    const last = Number(range[2] ?? range[1]);
    for (let n = Number(range[1]); n <= last; n++) lines.add(n);
  }
  return [...lines].sort((a, b) => a - b);
}

// linesFromAttr reads back what the fence renderer wrote into data-hl.
export function linesFromAttr(attr: string | undefined): Set<number> {
  return new Set((attr ?? "").split(",").filter(Boolean).map(Number));
}

// wrapCodeLines puts every line of a colorized block in its own span, so the
// lines named by the fence can be banded and the rest can step back. The block
// is then laid out by those spans, so the <br> Monaco puts between lines is
// dropped, and one left over at the end does not become a blank last line.
// A span still open at a line break (a block comment, a raw string) is closed
// at the end of that line and reopened on the next, which keeps every line a
// well-formed fragment.
export function wrapCodeLines(html: string, hl: Set<number>): string {
  const tag = /<(\/?)([a-zA-Z][^>]*?)>/g;
  const open: string[] = [];
  const out: { html: string; text: string }[] = [];
  let cur = "";
  let text = "";
  let line = 1;
  let at = 0;

  const endLine = () => {
    const close = open
      .slice()
      .reverse()
      .map((t) => `</${/^<([a-zA-Z0-9]+)/.exec(t)![1]}>`)
      .join("");
    out.push({ html: `<span class="md-line${hl.has(line) ? " hl" : ""}">${cur}${close}</span>`, text });
    cur = open.join("");
    text = "";
    line++;
  };

  // Text carries a real newline only in a fence that was never colorized.
  const pushText = (chunk: string) => {
    const parts = chunk.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) endLine();
      cur += parts[i]!;
      text += parts[i]!;
    }
  };

  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    pushText(html.slice(at, m.index));
    at = tag.lastIndex;
    const t = m[0];
    const name = m[2]!.split(/[\s/>]/, 1)[0]!.toLowerCase();
    if (m[1] === "/") {
      open.pop();
      cur += t;
    } else if (name === "br") {
      endLine();
    } else if (t.endsWith("/>")) {
      cur += t;
    } else {
      open.push(t);
      cur += t;
    }
  }
  pushText(html.slice(at));
  out.push({ html: `<span class="md-line${hl.has(line) ? " hl" : ""}">${cur}</span>`, text });

  while (out.length > 1 && out[out.length - 1]!.text === "") out.pop();
  return out.map((l) => l.html).join("");
}
