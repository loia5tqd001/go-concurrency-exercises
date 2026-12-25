// The runner worker runs one linked program. It is created per run and
// terminated afterwards, so Stop can always kill it, even mid-loop.
import { runBinaryWithTrace, type SourceFile } from "./toolchain.ts";

// Matches the Go Playground's cap; past this a runaway print loop only
// makes the page slow.
const outputLimit = 4 << 20;

self.onmessage = async (e: MessageEvent) => {
  const { binary, argv, dir, files, tracePath } = e.data as {
    binary: Uint8Array;
    argv: string[];
    dir: string;
    files: SourceFile[];
    tracePath?: string;
  };

  const decoders = { 1: new TextDecoder(), 2: new TextDecoder() };
  let buffered = "";
  let bufferedFd: 1 | 2 = 1;
  let lastFlush = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let total = 0;
  let truncated = false;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (buffered) self.postMessage({ type: "output", fd: bufferedFd, text: buffered });
    buffered = "";
    lastFlush = performance.now();
  };

  const onOutput = (fd: 1 | 2, bytes: Uint8Array) => {
    if (truncated) return;
    total += bytes.length;
    if (total > outputLimit) {
      truncated = true;
      flush();
      self.postMessage({ type: "output", fd: 2, text: "\n[output truncated after 4 MB]\n" });
      return;
    }
    if (fd !== bufferedFd) flush();
    bufferedFd = fd;
    buffered += decoders[fd].decode(bytes, { stream: true });
    // Go can print for a long stretch without yielding to the event loop,
    // where the timer could not fire, so flush by elapsed time as well.
    if (performance.now() - lastFlush > 50) flush();
    else timer ??= setTimeout(flush, 50);
  };

  let code: number;
  let trace: Uint8Array | undefined;
  try {
    const result = await runBinaryWithTrace(binary, { argv, dir, files, tracePath, onOutput });
    code = result.code;
    trace = result.trace;
  } catch (err) {
    onOutput(2, new TextEncoder().encode(`\n${err}\n`));
    code = 2;
  }
  flush();
  if (trace) self.postMessage({ type: "exit", code, trace }, { transfer: [trace.buffer] });
  else self.postMessage({ type: "exit", code });
};
