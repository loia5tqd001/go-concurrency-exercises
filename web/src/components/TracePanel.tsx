// Interactive SVG timeline for real Go 1.25 runtime/trace data captured from
// the in-browser WASM test binary.

import { useMemo, useState } from "react";
import type { ParsedTrace, TraceGoroutine, TraceSpan } from "../runner/traceParser.ts";

interface Props {
  trace: ParsedTrace;
  files: ReadonlySet<string>;
  onOpenLocation: (file: string, line: number) => void;
}

const ROW_H = 18;
const LABEL_W = 148;
const TIMELINE_W = 540;
const AXIS_H = 18;
const MAX_ROWS = 48;

function shortName(name: string): string {
  const clean = name.replace(/^github\.com\/[^/]+\/[^/]+\//, "");
  return clean.length > 22 ? `…${clean.slice(-21)}` : clean;
}

function fmtMs(ms: number): string {
  if (ms >= 100) return `${ms.toFixed(0)} ms`;
  if (ms >= 1) return `${ms.toFixed(2)} ms`;
  return `${(ms * 1000).toFixed(0)} µs`;
}

export function TracePanel({ trace, files, onOpenLocation }: Props) {
  const [hideRuntime, setHideRuntime] = useState(true);
  const [selected, setSelected] = useState<{ g: TraceGoroutine; span: TraceSpan } | null>(null);

  const visible = useMemo(() => {
    const filtered = hideRuntime ? trace.goroutines.filter((g) => !g.isRuntime) : trace.goroutines;
    return filtered.slice(0, MAX_ROWS);
  }, [trace.goroutines, hideRuntime]);

  const hiddenCount = trace.goroutines.length - trace.goroutines.filter((g) => !g.isRuntime).length;
  const totalCount = hideRuntime ? trace.summary.userGoroutines : trace.summary.totalGoroutines;
  const duration = Math.max(0.01, trace.summary.durationMs);
  const svgH = AXIS_H + visible.length * ROW_H + 8;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const topWait = trace.summary.topBlockReasons[0];

  const xOf = (ms: number): number => LABEL_W + Math.min(1, Math.max(0, ms / duration)) * (TIMELINE_W - 16);

  return (
    <div className="trace-panel" role="region" aria-label="Execution trace timeline">
      <div className="trace-summary">
        <span>
          <strong>{trace.summary.userGoroutines}</strong> user G · peak <strong>{trace.summary.peakLive}</strong> live ·{" "}
          <strong>{fmtMs(duration)}</strong>
          {topWait ? (
            <>
              {" "}
              · top wait: <code>{topWait.reason}</code>
            </>
          ) : null}
          {trace.summary.stillBlockedCount > 0 ? (
            <span className="trace-warn"> · {trace.summary.stillBlockedCount} still blocked</span>
          ) : null}
        </span>
        {hiddenCount > 0 && (
          <label className="trace-toggle">
            <input type="checkbox" checked={hideRuntime} onChange={(e) => setHideRuntime(e.target.checked)} />
            Hide runtime ({hiddenCount})
          </label>
        )}
      </div>

      {trace.summary.truncated && (
        <div className="trace-banner">
          {trace.summary.warning ?? "Trace ended early."} Showing captured events.
        </div>
      )}

      {visible.length === 0 ? (
        <p className="muted small trace-empty">No goroutine events found in this trace.</p>
      ) : (
        <div className="trace-scroll">
          <svg
            className="trace-svg"
            viewBox={`0 0 ${LABEL_W + TIMELINE_W} ${svgH}`}
            width="100%"
            preserveAspectRatio="xMinYMin meet"
          >
            {ticks.map((frac) => {
              const x = xOf(frac * duration);
              return (
                <g key={frac}>
                  <line x1={x} y1={AXIS_H - 4} x2={x} y2={svgH - 4} className="trace-grid" />
                  <text x={x} y={12} className="trace-axis" textAnchor={frac === 0 ? "start" : frac === 1 ? "end" : "middle"}>
                    {fmtMs(frac * duration)}
                  </text>
                </g>
              );
            })}

            {visible.map((g, rowIdx) => {
              const y = AXIS_H + rowIdx * ROW_H;
              const label = `G${g.id} ${shortName(g.name)}`;
              return (
                <g key={g.id} className="trace-row">
                  <text x={6} y={y + 12.5} className={`trace-label${g.stillBlocked ? " is-bad" : ""}`}>
                    <title>{`G${g.id} ${g.name}`}</title>
                    {label}
                  </text>
                  <line x1={LABEL_W} y1={y + ROW_H - 1} x2={LABEL_W + TIMELINE_W} y2={y + ROW_H - 1} className="trace-sep" />
                  {g.spans.map((sp, i) => {
                    const x0 = xOf(sp.startMs);
                    const x1 = Math.max(x0 + 2, xOf(sp.endMs));
                    const isLastBlocked = g.stillBlocked && i === g.spans.length - 1 && sp.state === "blocked";
                    const cls = isLastBlocked ? "is-stuck" : `is-${sp.state}`;
                    const active = selected?.g.id === g.id && selected.span === sp;
                    return (
                      <rect
                        key={i}
                        x={x0}
                        y={y + 3}
                        width={x1 - x0}
                        height={ROW_H - 7}
                        rx={2}
                        className={`trace-bar ${cls}${active ? " is-active" : ""}`}
                        onClick={() => setSelected({ g, span: sp })}
                        onMouseEnter={() => setSelected({ g, span: sp })}
                      >
                        <title>
                          {`G${g.id} · ${sp.state}${sp.reason ? ` (${sp.reason})` : ""} · ${fmtMs(sp.endMs - sp.startMs)}`}
                        </title>
                      </rect>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {totalCount > MAX_ROWS && (
        <div className="muted small trace-cap">Showing first {MAX_ROWS} of {totalCount} goroutines.</div>
      )}

      <div className="trace-inspector">
        <div className="trace-legend">
          <span><i className="sw is-running" /> running</span>
          <span><i className="sw is-blocked" /> waiting</span>
          <span><i className="sw is-runnable" /> runnable</span>
          <span><i className="sw is-stuck" /> blocked at end</span>
        </div>
        {selected ? (
          <div
            className="trace-detail"
            title={`G${selected.g.id} ${selected.g.name} · ${selected.span.state}${selected.span.reason ? ` (${selected.span.reason})` : ""} · ${fmtMs(selected.span.endMs - selected.span.startMs)}`}
          >
            <strong>G{selected.g.id}</strong> <code>{selected.g.name}</code> ·{" "}
            <span>{selected.span.state}</span>
            {selected.span.reason ? (
              <>
                {" "}
                (<code>{selected.span.reason}</code>)
              </>
            ) : null}{" "}
            · {fmtMs(selected.span.endMs - selected.span.startMs)}
            {selected.span.frame && selected.span.frame.file && files.has(selected.span.frame.file) && (
              <>
                {" "}
                ·{" "}
                <button
                  type="button"
                  className="trace-loc"
                  onClick={() => onOpenLocation(selected.span.frame!.file, selected.span.frame!.line || 1)}
                >
                  {selected.span.frame.file}:{selected.span.frame.line}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="trace-detail muted">Hover or click a bar to inspect state, wait reason, and source line.</div>
        )}
      </div>
    </div>
  );
}
