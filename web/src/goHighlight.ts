// Pure single-pass Go syntax highlighter for Markdown code fences and the
// instant static preview shown while Monaco finishes loading. Kept free of
// DOM and Monaco globals so Node tests can import it directly.

const KEYWORDS = new Set([
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "type",
  "var",
  // Predeclared constants styled with keywords to match editor palettes.
  "true",
  "false",
  "iota",
  "nil",
]);

const TYPES = new Set([
  "any",
  "bool",
  "byte",
  "comparable",
  "complex64",
  "complex128",
  "error",
  "float32",
  "float64",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "rune",
  "string",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uintptr",
]);

const BUILTINS = new Set([
  "append",
  "cap",
  "clear",
  "close",
  "complex",
  "copy",
  "delete",
  "imag",
  "len",
  "make",
  "max",
  "min",
  "new",
  "panic",
  "print",
  "println",
  "real",
  "recover",
]);

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c]!);
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code >= 128;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isHexDigit(code: number): boolean {
  return isDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function wrap(cls: string, text: string): string {
  return `<span class="${cls}">${esc(text)}</span>`;
}

// highlightGoHTML wraps Go tokens in span tags while preserving every input
// character verbatim (including tabs, newlines, and whitespace).
export function highlightGoHTML(src: string): string {
  const n = src.length;
  let out = "";
  let i = 0;
  let plainStart = 0;
  let afterDot = false;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      out += esc(src.slice(plainStart, end));
    }
  };

  while (i < n) {
    const c = src.charCodeAt(i);
    const next = i + 1 < n ? src.charCodeAt(i + 1) : 0;

    // Line comment: //...
    if (c === 47 && next === 47) {
      flushPlain(i);
      const start = i;
      i += 2;
      while (i < n && src.charCodeAt(i) !== 10) i++;
      out += wrap("tok-com", src.slice(start, i));
      plainStart = i;
      continue;
    }

    // Block comment: /*...*/
    if (c === 47 && next === 42) {
      flushPlain(i);
      const start = i;
      i += 2;
      while (i < n) {
        if (src.charCodeAt(i) === 42 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
          i += 2;
          break;
        }
        i++;
      }
      out += wrap("tok-com", src.slice(start, i));
      plainStart = i;
      continue;
    }

    // Raw string: `...` (no escapes)
    if (c === 96) {
      flushPlain(i);
      const start = i;
      i++;
      while (i < n && src.charCodeAt(i) !== 96) i++;
      if (i < n) i++;
      out += wrap("tok-str", src.slice(start, i));
      plainStart = i;
      afterDot = false;
      continue;
    }

    // Interpreted string: "..."
    if (c === 34) {
      flushPlain(i);
      const start = i;
      i++;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 92 && i + 1 < n) {
          i += 2;
          continue;
        }
        i++;
        if (ch === 34 || ch === 10) break;
      }
      out += wrap("tok-str", src.slice(start, i));
      plainStart = i;
      afterDot = false;
      continue;
    }

    // Rune literal: '...'
    if (c === 39) {
      flushPlain(i);
      const start = i;
      i++;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 92 && i + 1 < n) {
          i += 2;
          continue;
        }
        i++;
        if (ch === 39 || ch === 10) break;
      }
      out += wrap("tok-str", src.slice(start, i));
      plainStart = i;
      afterDot = false;
      continue;
    }

    // Number literal (integer, hex/bin/octal, float, imaginary, `_` separators).
    if (isDigit(c) || (c === 46 && isDigit(next))) {
      flushPlain(i);
      const start = i;
      if (c === 48 && (next === 120 || next === 88)) {
        i += 2;
        while (i < n && (isHexDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95 || src.charCodeAt(i) === 46)) i++;
        if (i < n && (src.charCodeAt(i) === 112 || src.charCodeAt(i) === 80)) {
          i++;
          if (i < n && (src.charCodeAt(i) === 43 || src.charCodeAt(i) === 45)) i++;
          while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
        }
      } else if (c === 48 && (next === 98 || next === 66)) {
        i += 2;
        while (i < n && (src.charCodeAt(i) === 48 || src.charCodeAt(i) === 49 || src.charCodeAt(i) === 95)) i++;
      } else if (c === 48 && (next === 111 || next === 79)) {
        i += 2;
        while (i < n && ((src.charCodeAt(i) >= 48 && src.charCodeAt(i) <= 55) || src.charCodeAt(i) === 95)) i++;
      } else {
        while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
        if (i < n && src.charCodeAt(i) === 46 && (i + 1 >= n || src.charCodeAt(i + 1) !== 46)) {
          i++;
          while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
        }
        if (i < n && (src.charCodeAt(i) === 101 || src.charCodeAt(i) === 69)) {
          i++;
          if (i < n && (src.charCodeAt(i) === 43 || src.charCodeAt(i) === 45)) i++;
          while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
        }
      }
      if (i < n && src.charCodeAt(i) === 105) i++;
      out += wrap("tok-num", src.slice(start, i));
      plainStart = i;
      afterDot = false;
      continue;
    }

    // Identifier or keyword/type/builtin.
    if (isIdentStart(c)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(src.charCodeAt(i))) i++;
      const word = src.slice(start, i);
      if (!afterDot) {
        const cls = KEYWORDS.has(word)
          ? "tok-kw"
          : TYPES.has(word)
            ? "tok-type"
            : BUILTINS.has(word)
              ? "tok-fn"
              : null;
        if (cls !== null) {
          flushPlain(start);
          out += wrap(cls, word);
          plainStart = i;
        }
      }
      afterDot = false;
      continue;
    }

    if (c === 46) {
      afterDot = true;
    } else if (!isSpace(c)) {
      afterDot = false;
    }
    i++;
  }

  flushPlain(n);
  return out;
}
