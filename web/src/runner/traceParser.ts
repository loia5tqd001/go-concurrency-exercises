// Pure-TypeScript parser for Go 1.25 execution traces (tracev2 wire format).
// Zero extra WASM bytes are needed: test binaries write -test.trace to MemFS,
// and this module decodes batches, string/stack tables, and goroutine spans.
//
// Browser note: on GOOS=js GOARCH=wasm without COOP/COEP headers,
// performance.now() is clamped to 100 us, so trace timestamps can tie.
// Within each generation we preserve batch/event sequence order so causal
// transitions (GoCreate -> GoStart -> GoBlock -> GoUnblock) never invert.

export interface TraceFrame {
  func: string;
  file: string;
  line: number;
}

export type TraceSpanState = "running" | "runnable" | "blocked" | "syscall";

export interface TraceSpan {
  startMs: number;
  endMs: number;
  state: TraceSpanState;
  reason?: string;
  frame?: TraceFrame;
}

export interface TraceGoroutine {
  id: number;
  name: string;
  file?: string;
  line?: number;
  isRuntime: boolean;
  stillBlocked: boolean;
  blockedReason?: string;
  spans: TraceSpan[];
  runningMs: number;
  blockedMs: number;
}

export interface TraceSummary {
  durationMs: number;
  totalGoroutines: number;
  userGoroutines: number;
  peakLive: number;
  stillBlockedCount: number;
  topBlockReasons: { reason: string; count: number; totalMs: number }[];
  truncated: boolean;
  version?: string;
  warning?: string;
}

export interface ParsedTrace {
  summary: TraceSummary;
  goroutines: TraceGoroutine[];
}

// Event opcodes from Go 1.25 src/internal/trace/tracev2/events.go.
const EvEventBatch = 1;
const EvStacks = 2;
const EvStack = 3;
const EvStrings = 4;
const EvString = 5;
const EvCPUSamples = 6;
const EvFrequency = 8;
const EvGoCreate = 14;
const EvGoCreateSyscall = 15;
const EvGoStart = 16;
const EvGoDestroy = 17;
const EvGoDestroySyscall = 18;
const EvGoStop = 19;
const EvGoBlock = 20;
const EvGoUnblock = 21;
const EvGoSyscallBegin = 22;
const EvGoSyscallEnd = 23;
const EvGoSyscallEndBlocked = 24;
const EvGoStatus = 25;
const EvGoSwitch = 45;
const EvGoSwitchDestroy = 46;
const EvGoCreateBlocked = 47;
const EvGoStatusStack = 48;
const EvExperimentalBatch = 49;
const EvSync = 50;

const MAX_BATCH_SIZE = 64 << 10;
const NO_THREAD = 18446744073709551615n;

interface EventSpec {
  args: number;
  hasData?: boolean;
  isStack?: boolean;
}

// Exact Go 1.25 event specifications (indices match tracev2.EventType).
const SPECS: Record<number, EventSpec> = {
  1: { args: 4 }, // EvEventBatch
  2: { args: 0 }, // EvStacks
  3: { args: 2, isStack: true }, // EvStack
  4: { args: 0 }, // EvStrings
  5: { args: 1, hasData: true }, // EvString
  6: { args: 0 }, // EvCPUSamples
  7: { args: 5 }, // EvCPUSample
  8: { args: 1 }, // EvFrequency
  9: { args: 3 }, // EvProcsChange
  10: { args: 3 }, // EvProcStart
  11: { args: 1 }, // EvProcStop
  12: { args: 4 }, // EvProcSteal
  13: { args: 3 }, // EvProcStatus
  14: { args: 4 }, // EvGoCreate
  15: { args: 2 }, // EvGoCreateSyscall
  16: { args: 3 }, // EvGoStart
  17: { args: 1 }, // EvGoDestroy
  18: { args: 1 }, // EvGoDestroySyscall
  19: { args: 3 }, // EvGoStop
  20: { args: 3 }, // EvGoBlock
  21: { args: 4 }, // EvGoUnblock
  22: { args: 3 }, // EvGoSyscallBegin
  23: { args: 1 }, // EvGoSyscallEnd
  24: { args: 1 }, // EvGoSyscallEndBlocked
  25: { args: 4 }, // EvGoStatus
  26: { args: 3 }, // EvSTWBegin
  27: { args: 1 }, // EvSTWEnd
  28: { args: 2 }, // EvGCActive
  29: { args: 3 }, // EvGCBegin
  30: { args: 2 }, // EvGCEnd
  31: { args: 2 }, // EvGCSweepActive
  32: { args: 2 }, // EvGCSweepBegin
  33: { args: 3 }, // EvGCSweepEnd
  34: { args: 2 }, // EvGCMarkAssistActive
  35: { args: 2 }, // EvGCMarkAssistBegin
  36: { args: 1 }, // EvGCMarkAssistEnd
  37: { args: 2 }, // EvHeapAlloc
  38: { args: 2 }, // EvHeapGoal
  39: { args: 2 }, // EvGoLabel
  40: { args: 5 }, // EvUserTaskBegin
  41: { args: 3 }, // EvUserTaskEnd
  42: { args: 4 }, // EvUserRegionBegin
  43: { args: 4 }, // EvUserRegionEnd
  44: { args: 5 }, // EvUserLog
  45: { args: 3 }, // EvGoSwitch
  46: { args: 3 }, // EvGoSwitchDestroy
  47: { args: 4 }, // EvGoCreateBlocked
  48: { args: 5 }, // EvGoStatusStack
  49: { args: 4, hasData: true }, // EvExperimentalBatch (handled specially)
  50: { args: 0 }, // EvSync
  51: { args: 4 }, // EvClockSnapshot
  52: { args: 0 }, // EvEndOfGeneration
  // Experimental AllocFree events (Go 1.23+, MaxEvent=127).
  128: { args: 4 }, // EvSpan
  129: { args: 4 }, // EvSpanAlloc
  130: { args: 2 }, // EvSpanFree
  131: { args: 3 }, // EvHeapObject
  132: { args: 3 }, // EvHeapObjectAlloc
  133: { args: 2 }, // EvHeapObjectFree
  134: { args: 3 }, // EvGoroutineStack
  135: { args: 3 }, // EvGoroutineStackAlloc
  136: { args: 2 }, // EvGoroutineStackFree
};

class Cursor {
  pos = 0;
  readonly bytes: Uint8Array;
  readonly end: number;

  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.pos = start;
    this.end = end;
  }

  get eof(): boolean {
    return this.pos >= this.end;
  }

  readByte(): number | null {
    if (this.pos >= this.end) return null;
    return this.bytes[this.pos++]!;
  }

  readUvarint(): bigint | null {
    let x = 0n;
    let s = 0n;
    for (let i = 0; i < 10; i++) {
      const b = this.readByte();
      if (b === null) return null;
      if (b < 0x80) {
        if (i === 9 && b > 1) return null;
        return x | (BigInt(b) << s);
      }
      x |= BigInt(b & 0x7f) << s;
      s += 7n;
    }
    return null;
  }

  readArgs(n: number): bigint[] | null {
    const out: bigint[] = [];
    for (let i = 0; i < n; i++) {
      const v = this.readUvarint();
      if (v === null) return null;
      out.push(v);
    }
    return out;
  }

  readBytes(n: number): Uint8Array | null {
    if (n < 0 || this.pos + n > this.end) return null;
    const slice = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return slice;
  }
}

interface RawBatch {
  m: bigint;
  baseTime: bigint;
  data: Uint8Array;
}

interface Generation {
  gen: bigint;
  freq: number;
  strings: Map<number, string>;
  stacks: Map<number, { funcId: number; fileId: number; line: number }[]>;
  batches: RawBatch[];
}

interface GoRecord {
  id: number;
  name: string;
  file?: string;
  line?: number;
  isRuntime: boolean;
  state: TraceSpanState | "dead" | "none";
  stateStart: number;
  reason?: string;
  frame?: TraceFrame;
  spans: TraceSpan[];
  created: boolean;
  destroyed: boolean;
}

interface ReplayEvent {
  gen: bigint;
  seq: number;
  ts: bigint;
  m: string;
  typ: number;
  args: bigint[];
}

const decoder = new TextDecoder();

function emptyTrace(warning: string, truncated = true): ParsedTrace {
  return {
    summary: {
      durationMs: 0,
      totalGoroutines: 0,
      userGoroutines: 0,
      peakLive: 0,
      stillBlockedCount: 0,
      topBlockReasons: [],
      truncated,
      warning,
    },
    goroutines: [],
  };
}

function isRuntimeFunc(name: string): boolean {
  return (
    name === "" ||
    name.startsWith("runtime.") ||
    name.startsWith("runtime/") ||
    name.startsWith("internal/runtime/") ||
    name.startsWith("syscall.") ||
    name.startsWith("syscall/")
  );
}

function pickUserFrame(frames: TraceFrame[]): TraceFrame | undefined {
  for (const frame of frames) {
    if (frame.func.startsWith("main.")) return frame;
  }
  for (const frame of frames) {
    if (!isRuntimeFunc(frame.func)) return frame;
  }
  return frames[0];
}

function shortFile(file: string): string {
  const slash = file.lastIndexOf("/");
  return slash >= 0 ? file.slice(slash + 1) : file;
}

function getGen(gens: Map<bigint, Generation>, genId: bigint): Generation {
  let g = gens.get(genId);
  if (!g) {
    g = { gen: genId, freq: 0, strings: new Map(), stacks: new Map(), batches: [] };
    gens.set(genId, g);
  }
  return g;
}

function parseStringsBatch(data: Uint8Array, gen: Generation): boolean {
  const cur = new Cursor(data, 1);
  while (!cur.eof) {
    const ev = cur.readByte();
    if (ev !== EvString) return false;
    const id = cur.readUvarint();
    const len = cur.readUvarint();
    if (id === null || len === null) return false;
    const raw = cur.readBytes(Number(len));
    if (raw === null) return false;
    gen.strings.set(Number(id), decoder.decode(raw));
  }
  return true;
}

function parseStacksBatch(data: Uint8Array, gen: Generation): boolean {
  const cur = new Cursor(data, 1);
  while (!cur.eof) {
    const ev = cur.readByte();
    if (ev !== EvStack) return false;
    const id = cur.readUvarint();
    const nframes = cur.readUvarint();
    if (id === null || nframes === null) return false;
    const frames: { funcId: number; fileId: number; line: number }[] = [];
    for (let i = 0; i < Number(nframes); i++) {
      const f = cur.readArgs(4);
      if (f === null) return false;
      frames.push({ funcId: Number(f[1]!), fileId: Number(f[2]!), line: Number(f[3]!) });
    }
    gen.stacks.set(Number(id), frames);
  }
  return true;
}

function parseSyncBatch(data: Uint8Array, gen: Generation): boolean {
  const cur = new Cursor(data, 1);
  while (!cur.eof) {
    const ev = cur.readByte();
    if (ev === null) return false;
    if (ev === EvFrequency) {
      const freq = cur.readUvarint();
      if (freq === null) return false;
      gen.freq = Number(freq);
      continue;
    }
    const spec = SPECS[ev];
    if (!spec) return false;
    if (cur.readArgs(spec.args) === null) return false;
  }
  return true;
}

function resolveFrame(gen: Generation, stackId: number): TraceFrame | undefined {
  const raw = gen.stacks.get(stackId);
  if (!raw || raw.length === 0) return undefined;
  const frames: TraceFrame[] = raw.map((f) => ({
    func: gen.strings.get(f.funcId) ?? "",
    file: shortFile(gen.strings.get(f.fileId) ?? ""),
    line: f.line,
  }));
  return pickUserFrame(frames);
}

export function parseGoTrace(bytes: Uint8Array): ParsedTrace {
  if (bytes.length === 0) {
    return emptyTrace("No trace data was written. The test may have stopped before finishing.");
  }
  if (bytes.length < 16) {
    return emptyTrace("Trace header is incomplete.");
  }

  const header = decoder.decode(bytes.subarray(0, 16)).replace(/\0+$/, "").trim();
  if (!header.startsWith("go 1.2")) {
    return emptyTrace(`Unsupported trace header: "${header}".`);
  }

  const gens = new Map<bigint, Generation>();
  const cur = new Cursor(bytes, 16);
  let truncated = false;
  let warning: string | undefined;

  while (!cur.eof) {
    const ev = cur.readByte();
    if (ev === null) break;
    if (ev !== EvEventBatch && ev !== EvExperimentalBatch) {
      truncated = true;
      warning = `Stopped early at unexpected batch byte ${ev}.`;
      break;
    }
    const isExp = ev === EvExperimentalBatch;
    if (isExp && cur.readByte() === null) {
      truncated = true;
      warning = "Trace ended inside an experimental batch header.";
      break;
    }
    const hdr = cur.readArgs(4);
    if (hdr === null) {
      truncated = true;
      warning = "Trace ended inside a batch header.";
      break;
    }
    const [genId, m, baseTime, size] = hdr as [bigint, bigint, bigint, bigint];
    if (size > BigInt(MAX_BATCH_SIZE)) {
      truncated = true;
      warning = "Trace batch size exceeded limit.";
      break;
    }
    const data = cur.readBytes(Number(size));
    if (data === null) {
      truncated = true;
      warning = "Trace ended mid-batch (program may have panicked, deadlocked, or been stopped).";
      break;
    }
    if (isExp || data.length === 0) continue;

    const gen = getGen(gens, genId);
    const first = data[0]!;
    if (first === EvStrings) {
      if (!parseStringsBatch(data, gen)) truncated = true;
    } else if (first === EvStacks) {
      if (!parseStacksBatch(data, gen)) truncated = true;
    } else if (first === EvCPUSamples) {
      continue;
    } else if (first === EvSync || first === EvFrequency) {
      if (!parseSyncBatch(data, gen)) truncated = true;
    } else {
      gen.batches.push({ m, baseTime, data });
    }
  }

  const orderedGens = [...gens.values()].sort((a, b) => (a.gen < b.gen ? -1 : a.gen > b.gen ? 1 : 0));
  if (orderedGens.length === 0) {
    return emptyTrace(warning ?? "Trace contains no events yet.", true);
  }

  // Fallback frequency (Go 1.25 sync batch normally sets this; js/wasm emits ticks).
  let freq = orderedGens.find((g) => g.freq > 0)?.freq ?? 1_000_000_000;
  let globalMinTs: bigint | undefined;
  let globalMaxTs: bigint | undefined;
  let seq = 0;

  const eventsByGen: { gen: Generation; events: ReplayEvent[] }[] = [];
  for (const gen of orderedGens) {
    if (gen.freq > 0) freq = gen.freq;
    const events: ReplayEvent[] = [];
    for (const batch of gen.batches) {
      if (batch.m === NO_THREAD) continue;
      const bcur = new Cursor(batch.data);
      let ts = batch.baseTime;
      const mKey = batch.m.toString();
      while (!bcur.eof) {
        const typ = bcur.readByte();
        if (typ === null) break;
        const spec = SPECS[typ];
        if (!spec) {
          truncated = true;
          warning ??= `Skipped unknown trace event opcode ${typ}.`;
          break;
        }
        const args = bcur.readArgs(spec.args);
        if (args === null) {
          truncated = true;
          break;
        }
        if (spec.isStack) {
          const nframes = Number(args[1] ?? 0n);
          if (bcur.readArgs(nframes * 4) === null) {
            truncated = true;
            break;
          }
          continue;
        }
        if (spec.hasData) {
          const len = Number(args[0] ?? 0n);
          if (bcur.readBytes(len) === null) {
            truncated = true;
            break;
          }
          continue;
        }
        // Timed events start with dt in args[0].
        ts += args[0]!;
        if (globalMinTs === undefined || ts < globalMinTs) globalMinTs = ts;
        if (globalMaxTs === undefined || ts > globalMaxTs) globalMaxTs = ts;
        events.push({ gen: gen.gen, seq: seq++, ts, m: mKey, typ, args });
      }
    }
    // Preserve causal order within clamped-clock runs while sorting across Ms by timestamp.
    events.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.seq - b.seq));
    eventsByGen.push({ gen, events });
  }

  if (globalMinTs === undefined || globalMaxTs === undefined) {
    return emptyTrace(warning ?? "Trace contains no goroutine events.", truncated);
  }

  const toMs = (ts: bigint): number => (Number(ts - globalMinTs!) / freq) * 1000;
  const durationMs = Math.max(0.01, toMs(globalMaxTs));

  const records = new Map<number, GoRecord>();
  const mRunning = new Map<string, number>();

  const ensureG = (id: number): GoRecord => {
    let rec = records.get(id);
    if (!rec) {
      rec = {
        id,
        name: `G${id}`,
        isRuntime: true,
        state: "none",
        stateStart: 0,
        spans: [],
        created: false,
        destroyed: false,
      };
      records.set(id, rec);
    }
    return rec;
  };

  const setNameFromFrame = (rec: GoRecord, frame?: TraceFrame): void => {
    if (!frame || !frame.func) return;
    const incomingRuntime = isRuntimeFunc(frame.func);
    if (rec.name === `G${rec.id}` || (rec.isRuntime && !incomingRuntime)) {
      rec.name = frame.func;
      rec.file = frame.file || undefined;
      rec.line = frame.line || undefined;
      rec.isRuntime = incomingRuntime;
    }
  };

  const transition = (
    rec: GoRecord,
    next: TraceSpanState | "dead",
    atMs: number,
    reason?: string,
    frame?: TraceFrame,
  ): void => {
    if (rec.state !== "none" && rec.state !== "dead") {
      const endMs = Math.max(rec.stateStart, atMs);
      if (endMs > rec.stateStart || rec.state === "blocked") {
        rec.spans.push({
          startMs: rec.stateStart,
          endMs,
          state: rec.state,
          reason: rec.reason,
          frame: rec.frame,
        });
      }
    }
    rec.state = next;
    rec.stateStart = atMs;
    rec.reason = reason;
    rec.frame = frame;
    if (next === "dead") rec.destroyed = true;
  };

  for (const { gen, events } of eventsByGen) {
    for (const ev of events) {
      const atMs = toMs(ev.ts);
      const curGId = mRunning.get(ev.m);
      const curG = curGId !== undefined ? ensureG(curGId) : undefined;

      switch (ev.typ) {
        case EvGoCreate:
        case EvGoCreateBlocked: {
          const newId = Number(ev.args[1]!);
          const newStack = Number(ev.args[2]!);
          const rec = ensureG(newId);
          rec.created = true;
          const frame = resolveFrame(gen, newStack);
          setNameFromFrame(rec, frame);
          transition(rec, ev.typ === EvGoCreate ? "runnable" : "blocked", atMs, undefined, frame);
          break;
        }
        case EvGoCreateSyscall: {
          const newId = Number(ev.args[1]!);
          const rec = ensureG(newId);
          rec.created = true;
          transition(rec, "syscall", atMs);
          break;
        }
        case EvGoStatus:
        case EvGoStatusStack: {
          const gId = Number(ev.args[1]!);
          const mId = ev.args[2]!;
          const gStatus = Number(ev.args[3]!);
          const rec = ensureG(gId);
          if (ev.typ === EvGoStatusStack) {
            setNameFromFrame(rec, resolveFrame(gen, Number(ev.args[4]!)));
          }
          if (gStatus === 2) {
            mRunning.set(mId.toString(), gId);
            transition(rec, "running", atMs);
          } else if (gStatus === 1) {
            transition(rec, "runnable", atMs);
          } else if (gStatus === 3) {
            transition(rec, "syscall", atMs);
          } else if (gStatus === 4) {
            transition(rec, "blocked", atMs);
          }
          break;
        }
        case EvGoStart: {
          const gId = Number(ev.args[1]!);
          const rec = ensureG(gId);
          mRunning.set(ev.m, gId);
          transition(rec, "running", atMs);
          break;
        }
        case EvGoStop: {
          if (curG) {
            const reason = gen.strings.get(Number(ev.args[1]!)) ?? "yield";
            const frame = resolveFrame(gen, Number(ev.args[2]!));
            setNameFromFrame(curG, frame);
            transition(curG, "runnable", atMs, reason, frame);
            mRunning.delete(ev.m);
          }
          break;
        }
        case EvGoBlock: {
          if (curG) {
            const reason = gen.strings.get(Number(ev.args[1]!)) ?? "blocked";
            const frame = resolveFrame(gen, Number(ev.args[2]!));
            setNameFromFrame(curG, frame);
            transition(curG, "blocked", atMs, reason, frame);
            mRunning.delete(ev.m);
          }
          break;
        }
        case EvGoUnblock: {
          const gId = Number(ev.args[1]!);
          const rec = ensureG(gId);
          transition(rec, "runnable", atMs);
          break;
        }
        case EvGoDestroy:
        case EvGoDestroySyscall: {
          if (curG) {
            transition(curG, "dead", atMs);
            mRunning.delete(ev.m);
          }
          break;
        }
        case EvGoSwitch:
        case EvGoSwitchDestroy: {
          if (curG) {
            transition(curG, ev.typ === EvGoSwitchDestroy ? "dead" : "runnable", atMs);
          }
          const nextId = Number(ev.args[1]!);
          const nextG = ensureG(nextId);
          mRunning.set(ev.m, nextId);
          transition(nextG, "running", atMs);
          break;
        }
        case EvGoSyscallBegin: {
          if (curG) {
            const frame = resolveFrame(gen, Number(ev.args[2]!));
            setNameFromFrame(curG, frame);
            transition(curG, "syscall", atMs, "syscall", frame);
          }
          break;
        }
        case EvGoSyscallEnd: {
          if (curG) transition(curG, "running", atMs);
          break;
        }
        case EvGoSyscallEndBlocked: {
          if (curG) {
            transition(curG, "runnable", atMs);
            mRunning.delete(ev.m);
          }
          break;
        }
      }
    }
  }

  // Close open spans at trace end and gather summary metrics.
  const goroutines: TraceGoroutine[] = [];
  const blockAgg = new Map<string, { count: number; totalMs: number }>();
  const lifeEvents: { t: number; delta: number }[] = [];

  for (const rec of records.values()) {
    const stillBlocked = rec.state === "blocked" && !rec.destroyed;
    const blockedReason = stillBlocked ? rec.reason : undefined;
    if (rec.state !== "none" && rec.state !== "dead") {
      rec.spans.push({
        startMs: rec.stateStart,
        endMs: Math.max(rec.stateStart, durationMs),
        state: rec.state,
        reason: rec.reason,
        frame: rec.frame,
      });
    }
    if (rec.spans.length === 0) continue;

    let runningMs = 0;
    let blockedMs = 0;
    for (const sp of rec.spans) {
      const dur = Math.max(0, sp.endMs - sp.startMs);
      if (sp.state === "running") runningMs += dur;
      if (sp.state === "blocked") {
        blockedMs += dur;
        const key = sp.reason ?? "blocked";
        const curAgg = blockAgg.get(key) ?? { count: 0, totalMs: 0 };
        curAgg.count += 1;
        curAgg.totalMs += dur;
        blockAgg.set(key, curAgg);
      }
    }
    const firstStart = rec.spans[0]!.startMs;
    const lastEnd = rec.spans[rec.spans.length - 1]!.endMs;
    lifeEvents.push({ t: firstStart, delta: 1 });
    lifeEvents.push({ t: lastEnd, delta: -1 });

    goroutines.push({
      id: rec.id,
      name: rec.name,
      file: rec.file,
      line: rec.line,
      isRuntime: rec.isRuntime,
      stillBlocked,
      blockedReason,
      spans: rec.spans,
      runningMs,
      blockedMs,
    });
  }

  // Sort user goroutines first, then by ID.
  goroutines.sort((a, b) => Number(a.isRuntime) - Number(b.isRuntime) || a.id - b.id);

  lifeEvents.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let live = 0;
  let peakLive = 0;
  for (const ev of lifeEvents) {
    live += ev.delta;
    if (live > peakLive) peakLive = live;
  }

  const topBlockReasons = [...blockAgg.entries()]
    .map(([reason, v]) => ({ reason, count: v.count, totalMs: v.totalMs }))
    .sort((a, b) => b.totalMs - a.totalMs || b.count - a.count)
    .slice(0, 4);

  return {
    summary: {
      durationMs,
      totalGoroutines: goroutines.length,
      userGoroutines: goroutines.filter((g) => !g.isRuntime).length,
      peakLive,
      stillBlockedCount: goroutines.filter((g) => g.stillBlocked && !g.isRuntime).length,
      topBlockReasons,
      truncated,
      version: header,
      warning,
    },
    goroutines,
  };
}
