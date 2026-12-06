// Pure Go source scanning for Monaco folding ranges and leading exercise
// header detection. Kept free of Monaco globals so Node tests can run it.

export interface GoFoldRange {
  start: number; // 1-based inclusive
  end: number; // 1-based inclusive
  kind: "comment" | "region";
}

export interface LeadingHeader {
  start: number; // 1-based start line of leading // block
  end: number; // 1-based end line of leading // block
}

// leadingHeader returns the 1-based span of a leading // header block when it
// sits directly above `package ...` and spans at least minLines lines.
export function leadingHeader(src: string, minLines = 10): LeadingHeader | null {
  const lines = src.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i]!.trim() === "") i++;
  if (i >= lines.length || !lines[i]!.trimStart().startsWith("//")) return null;
  const start = i + 1;
  while (i < lines.length && lines[i]!.trimStart().startsWith("//")) i++;
  const end = i;
  let j = i;
  while (j < lines.length && lines[j]!.trim() === "") j++;
  if (j >= lines.length || !lines[j]!.trimStart().startsWith("package ")) return null;
  return end - start + 1 >= minLines ? { start, end } : null;
}

// computeGoFoldRanges emits contiguous // comment blocks and multi-line {} / ()
// blocks, ignoring delimiters inside strings, rune literals, and comments.
export function computeGoFoldRanges(src: string): GoFoldRange[] {
  const lines = src.split(/\r?\n/);
  const out: GoFoldRange[] = [];

  // 1. Consecutive // line comment blocks (2+ lines).
  let commentStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const isComment = lines[i]!.trimStart().startsWith("//");
    if (isComment) {
      if (commentStart < 0) commentStart = i + 1;
    } else if (commentStart >= 0) {
      if (i >= commentStart + 1) out.push({ start: commentStart, end: i, kind: "comment" });
      commentStart = -1;
    }
  }
  if (commentStart >= 0 && lines.length >= commentStart + 1) {
    out.push({ start: commentStart, end: lines.length, kind: "comment" });
  }

  // 2. Multi-line { ... } and ( ... ) blocks, skipping comments and strings.
  const braces: number[] = [];
  const parens: number[] = [];
  let inBlockComment = false;
  let inRawString = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNo = i + 1;
    let inString = false;
    let inRune = false;

    for (let j = 0; j < line.length; j++) {
      const ch = line[j]!;
      const next = line[j + 1];

      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          j++;
        }
        continue;
      }
      if (inRawString) {
        if (ch === "`") inRawString = false;
        continue;
      }
      if (inString) {
        if (ch === "\\") j++;
        else if (ch === '"') inString = false;
        continue;
      }
      if (inRune) {
        if (ch === "\\") j++;
        else if (ch === "'") inRune = false;
        continue;
      }

      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        j++;
        continue;
      }
      if (ch === "`") {
        inRawString = true;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "'") {
        inRune = true;
        continue;
      }

      if (ch === "{") braces.push(lineNo);
      else if (ch === "}" && braces.length > 0) {
        const open = braces.pop()!;
        if (lineNo > open) out.push({ start: open, end: lineNo, kind: "region" });
      } else if (ch === "(") parens.push(lineNo);
      else if (ch === ")" && parens.length > 0) {
        const open = parens.pop()!;
        if (lineNo > open) out.push({ start: open, end: lineNo, kind: "region" });
      }
    }
  }

  return out;
}
