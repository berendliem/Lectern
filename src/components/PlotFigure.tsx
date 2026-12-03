"use client";

import { useId, useMemo, useState } from "react";
import { fitY, parsePlot, ticks, traceCurve, type Plot } from "@/lib/plot";

const WIDTH = 360;
const HEIGHT = 240;
const PAD = 28;

// Colour and dash both: a curve is told apart by its line as well as its hue.
const CURVE_STYLES = [
  { className: "text-blue-600 dark:text-blue-400", dash: undefined },
  { className: "text-orange-600 dark:text-orange-400", dash: "6 4" },
  { className: "text-emerald-600 dark:text-emerald-400", dash: "2 4" },
  { className: "text-violet-600 dark:text-violet-400", dash: "10 4 2 4" },
];

/** Two decimals at most, and none that are trailing zeros. */
const show = (value: number) => String(Math.round(value * 100) / 100);

/** A tick at its own precision, so 0.005 and 0.015 stay apart, without float noise like 0.30000000000000004. */
const tickLabel = (value: number) => String(Number(value.toPrecision(6)));

/**
 * Draws a ```plot fence. It takes the fence's text rather than a parsed plot so
 * a server component can render it: a parsed curve is a function, which cannot
 * cross to the client. A fence that does not parse says so in place, because the
 * card around it usually asks about the graph and would read as broken without it.
 */
export function PlotFigure({ source }: { source: string }) {
  const plot = useMemo(() => parsePlot(source), [source]);
  if (!plot) return <p className="my-3 text-[12px] text-muted-2">This graph couldn&apos;t be drawn.</p>;
  // Keyed, so the slider starts over when the card changes.
  return <Graph key={source} plot={plot} />;
}

/**
 * Everything the model wrote reaches the page as numbers and React text, never
 * as markup, so the figure has no sink for it. A slider, when the figure has
 * one, is the point of the card: the student drags it and watches the curve
 * answer the question.
 */
function Graph({ plot }: { plot: Plot }) {
  const id = useId();
  // Starts at the slider's first value, so the prompt decides where the student begins.
  const [s, setS] = useState(plot.slider?.min ?? 0);
  const [y0, y1] = useMemo(() => fitY(plot), [plot]);
  const [x0, x1] = plot.x;

  const px = (x: number) => PAD + ((x - x0) / (x1 - x0)) * (WIDTH - 2 * PAD);
  const py = (y: number) => HEIGHT - PAD - ((y - y0) / (y1 - y0)) * (HEIGHT - 2 * PAD);
  const xTicks = ticks(x0, x1);
  const yTicks = ticks(y0, y1);

  // An axis sits at zero when zero is in view, otherwise along the frame's edge.
  const axisY = py(Math.min(Math.max(0, y0), y1));
  const axisX = px(Math.min(Math.max(0, x0), x1));
  const labels = plot.curves.map((c) => c.label);
  const summary = `Graph of ${labels.length ? labels.join(", ") : "the marked points"}, x from ${show(x0)} to ${show(x1)}`;

  return (
    <figure className="not-prose my-3 flex flex-col gap-2 rounded-lg bg-surface-2 p-3">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary} className="mx-auto h-auto w-full max-w-md">
        <defs>
          <clipPath id={`${id}-frame`}>
            <rect x={PAD} y={PAD} width={WIDTH - 2 * PAD} height={HEIGHT - 2 * PAD} />
          </clipPath>
          <marker id={`${id}-head`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="currentColor" />
          </marker>
        </defs>

        <g className="text-line" stroke="currentColor" strokeWidth={1}>
          {xTicks.map((t, i) => (
            <line key={`gx${i}`} x1={px(t)} x2={px(t)} y1={PAD} y2={HEIGHT - PAD} />
          ))}
          {yTicks.map((t, i) => (
            <line key={`gy${i}`} x1={PAD} x2={WIDTH - PAD} y1={py(t)} y2={py(t)} />
          ))}
        </g>
        <g className="text-muted" stroke="currentColor" strokeWidth={1.25}>
          <line x1={PAD} x2={WIDTH - PAD} y1={axisY} y2={axisY} />
          <line x1={axisX} x2={axisX} y1={PAD} y2={HEIGHT - PAD} />
        </g>
        <g className="fill-muted text-[10px]">
          {xTicks.map((t, i) => (
            <text key={`lx${i}`} x={px(t)} y={HEIGHT - PAD + 14} textAnchor="middle">
              {tickLabel(t)}
            </text>
          ))}
          {yTicks.map((t, i) => (
            <text key={`ly${i}`} x={PAD - 5} y={py(t) + 3} textAnchor="end">
              {tickLabel(t)}
            </text>
          ))}
        </g>

        <g clipPath={`url(#${id}-frame)`} fill="none">
          {plot.curves.map((curve, i) => {
            const style = CURVE_STYLES[i % CURVE_STYLES.length];
            return traceCurve(curve, plot, s, [y0, y1]).map((run, j) => (
              <polyline
                key={`${i}-${j}`}
                className={style.className}
                stroke="currentColor"
                strokeWidth={2.25}
                strokeDasharray={style.dash}
                strokeLinejoin="round"
                points={run.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(" ")}
              />
            ));
          })}
          {plot.vectors.map(([vx, vy], i) => (
            <line
              key={`v${i}`}
              className="text-ink"
              stroke="currentColor"
              strokeWidth={2.25}
              x1={px(0)}
              y1={py(0)}
              x2={px(vx)}
              y2={py(vy)}
              markerEnd={`url(#${id}-head)`}
            />
          ))}
          {plot.points.map(([qx, qy], i) => (
            <circle key={`p${i}`} className="fill-ink" cx={px(qx)} cy={py(qy)} r={4} />
          ))}
        </g>
      </svg>

      {(labels.length > 0 || plot.points.length > 0 || plot.vectors.length > 0) && (
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-soft">
          {labels.map((label, i) => (
            <span key={`c${i}`} className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden="true" className={CURVE_STYLES[i % CURVE_STYLES.length].className}>
                <line x1="0" x2="22" y1="3" y2="3" stroke="currentColor" strokeWidth="2.25" strokeDasharray={CURVE_STYLES[i % CURVE_STYLES.length].dash} />
              </svg>
              <code className="font-mono">{label}</code>
            </span>
          ))}
          {plot.points.map(([qx, qy], i) => (
            <span key={`p${i}`} className="font-mono">
              point ({show(qx)}, {show(qy)})
            </span>
          ))}
          {plot.vectors.map(([vx, vy], i) => (
            <span key={`v${i}`} className="font-mono">
              vector ⟨{show(vx)}, {show(vy)}⟩
            </span>
          ))}
        </figcaption>
      )}

      {plot.slider && (
        <label className="flex items-center gap-3 text-[13px] text-ink">
          <span className="min-w-16 font-mono">
            {plot.slider.name} = {show(s)}
          </span>
          <input
            type="range"
            min={plot.slider.min}
            max={plot.slider.max}
            step={(plot.slider.max - plot.slider.min) / 100}
            value={s}
            onChange={(e) => setS(Number(e.target.value))}
            // Let go of focus once dragged: a focused input keeps Space, Enter,
            // digits and the arrows from reaching the deck's and quiz's shortcuts.
            onPointerUp={(e) => e.currentTarget.blur()}
            className="flex-1 accent-brand"
          />
        </label>
      )}
    </figure>
  );
}
