import type { ConstantNode, EvalFunction, FunctionNode, MathNode, OperatorNode, SymbolNode } from "mathjs";
import { parseOrNull } from "@/lib/math-answer";

/**
 * A ```plot fence in a flashcard or quiz question: a graph written as one plain
 * statement per line, because the model writes it inside a JSON string and
 * nested JSON is where smaller models break their escaping.
 *
 *   y = (x - a)^2
 *   x from -3 to 3
 *   y from -1 to 9
 *   point (1, 0)
 *   vector (2, 1)
 *   slider a from -3 to 3
 *
 * The expressions are model output from notes nobody vetted, so they parse
 * through the grader's hardened mathjs instance, and then may use only school
 * arithmetic: mathjs also has combinatorics that take minutes on a big enough
 * argument, and a curve is evaluated hundreds of times per drag. Like a diagram, a graph is all
 * or nothing: one line this file cannot read drops the whole figure, rather than
 * drawing something other than what the question is about.
 */

type Curve = { label: string; at: (x: number, s: number) => number };

export type Plot = {
  curves: Curve[];
  points: [number, number][];
  vectors: [number, number][];
  x: [number, number];
  /** Null means fit the curves. */
  y: [number, number] | null;
  slider: { name: string; min: number; max: number } | null;
};

const NUMBER = String.raw`-?\d+(?:\.\d+)?`;
const RANGE = new RegExp(String.raw`^(x|y) from (${NUMBER}) to (${NUMBER})$`);
const PAIR = new RegExp(String.raw`^(point|vector) ?\( ?(${NUMBER}) ?, ?(${NUMBER}) ?\)$`);
// One letter, never x or y (the axes) or e or i (a constant and the imaginary unit).
const SLIDER = new RegExp(String.raw`^slider ([a-df-hj-wz]) from (${NUMBER}) to (${NUMBER})$`);
// No `#`: mathjs reads the rest of the line as a comment, which would pass
// free text into the curve's label without it ever reaching the allowlist.
const CURVE = /^y ?= ?([^#]+)$/;

// Small enough that a figure renders in a frame on a phone, large enough for any card.
const MAX_LENGTH = 800;
const MAX_EXPRESSION = 120;
const MAX_CURVES = 4;
const MAX_MARKS = 8;
const MAX_COORDINATE = 1000;
const SAMPLES = 241;

const FUNCTIONS = new Set([
  "sqrt", "cbrt", "abs", "sign", "floor", "ceil", "round", "min", "max",
  "exp", "log", "log10", "log2",
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
]);
const OPERATORS = new Set(["add", "subtract", "multiply", "divide", "pow", "unaryMinus", "unaryPlus"]);
const CONSTANTS = new Set(["pi", "e"]);

/** True when the expression is numbers, x, the slider, pi, e, + - * / ^ and FUNCTIONS, and nothing else. */
function isPlain(node: MathNode, slider: string | null): boolean {
  let plain = true;
  node.traverse((child, path) => {
    switch (child.type) {
      case "ConstantNode":
        if (typeof (child as ConstantNode).value !== "number") plain = false;
        return;
      case "ParenthesisNode":
        return;
      case "OperatorNode":
        if (!OPERATORS.has((child as OperatorNode).fn)) plain = false;
        return;
      case "FunctionNode": {
        const fn = (child as FunctionNode).fn;
        if (fn.type !== "SymbolNode" || !FUNCTIONS.has((fn as SymbolNode).name)) plain = false;
        return;
      }
      case "SymbolNode": {
        // A function's name is a symbol too; its FunctionNode already vetted it.
        const name = (child as SymbolNode).name;
        if (path !== "fn" && name !== "x" && name !== slider && !CONSTANTS.has(name)) plain = false;
        return;
      }
      default:
        plain = false;
    }
  });
  return plain;
}

function number(text: string): number | null {
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE ? value : null;
}

function range(lo: string, hi: string): [number, number] | null {
  const a = number(lo);
  const b = number(hi);
  return a !== null && b !== null && a < b ? [a, b] : null;
}

/** NaN wherever the expression has no real value: off its domain, a complex root, an error. */
function curveAt(compiled: EvalFunction, slider: string | null): Curve["at"] {
  return (x, s) => {
    try {
      const value = compiled.evaluate(slider ? { x, [slider]: s } : { x });
      return typeof value === "number" ? value : NaN;
    } catch {
      return NaN;
    }
  };
}

export function parsePlot(raw: unknown): Plot | null {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return null;
  const lines = raw
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean);

  const plot: Plot = { curves: [], points: [], vectors: [], x: [-5, 5], y: null, slider: null };
  const expressions: string[] = [];

  const axes = new Set<string>();

  for (const line of lines) {
    const ranged = RANGE.exec(line);
    const pair = PAIR.exec(line);
    const slider = SLIDER.exec(line);
    const curve = CURVE.exec(line);
    if (ranged) {
      const value = range(ranged[2], ranged[3]);
      // A second range for the same axis is two answers to one question.
      if (!value || axes.has(ranged[1])) return null;
      axes.add(ranged[1]);
      plot[ranged[1] as "x" | "y"] = value;
    } else if (pair) {
      const at = [number(pair[2]), number(pair[3])];
      if (at[0] === null || at[1] === null) return null;
      plot[pair[1] === "point" ? "points" : "vectors"].push(at as [number, number]);
    } else if (slider) {
      const value = range(slider[2], slider[3]);
      if (!value || plot.slider) return null;
      plot.slider = { name: slider[1], min: value[0], max: value[1] };
    } else if (curve) {
      expressions.push(curve[1]);
    } else {
      return null;
    }
  }

  if (expressions.length > MAX_CURVES || plot.points.length > MAX_MARKS || plot.vectors.length > MAX_MARKS) return null;

  // Curves last, so a slider line may come after the curve that uses it.
  for (const expression of expressions) {
    if (expression.length > MAX_EXPRESSION) return null;
    const node = parseOrNull(expression);
    const slider = plot.slider?.name ?? null;
    if (!node || !isPlain(node, slider)) return null;
    const at = curveAt(node.compile(), slider);
    // sqrt(x) over negative x has no value anywhere in view: nothing to draw.
    // Checked at the slider's ends too: y = x^2/a has none at a = 0 alone.
    // At the drawing's own samples, so a curve defined only between coarser
    // samples is not judged empty.
    const xs = sampleXs(plot.x);
    if (!sliderPositions(plot).some((s) => xs.some((x) => Number.isFinite(at(x, s))))) return null;
    plot.curves.push({ label: `y = ${expression}`, at });
  }

  return plot.curves.length + plot.points.length + plot.vectors.length > 0 ? plot : null;
}

/** Where the slider is sampled when a whole range has to be judged at once: its ends and middle. */
function sliderPositions(plot: Plot): number[] {
  return plot.slider ? [plot.slider.min, (plot.slider.min + plot.slider.max) / 2, plot.slider.max] : [0];
}

/** Sample positions across the x range, shared by the parse, the fit and the drawing. */
function sampleXs([x0, x1]: [number, number]): number[] {
  return Array.from({ length: SAMPLES }, (_, i) => x0 + ((x1 - x0) * i) / (SAMPLES - 1));
}

/**
 * The y window when the figure names none. It is fitted once over the slider's
 * ends and middle, not per position, so dragging moves the curve and not the
 * axes. Quantiles rather than min and max, so 1/x near zero does not flatten
 * everything else into the axis.
 */
export function fitY(plot: Plot): [number, number] {
  if (plot.y) return plot.y;
  const values: number[] = [];
  for (const curve of plot.curves) {
    for (const s of sliderPositions(plot)) {
      for (const x of sampleXs(plot.x)) {
        const y = curve.at(x, s);
        if (Number.isFinite(y)) values.push(y);
      }
    }
  }
  values.sort((a, b) => a - b);
  const marks = [...plot.points, ...plot.vectors].map(([, y]) => y);
  if (plot.vectors.length) marks.push(0);
  const lo = Math.min(values[Math.floor(values.length * 0.02)] ?? Infinity, ...marks);
  const hi = Math.max(values[Math.ceil(values.length * 0.98) - 1] ?? -Infinity, ...marks);
  if (!Number.isFinite(hi - lo)) return [-5, 5];
  // Padded relative to the value: past about 1e16, adding 1 changes nothing
  // and a zero-height window puts NaN into every coordinate. Wide enough that
  // the ticks can still label the value at six significant digits.
  if (hi - lo < 1e-9) {
    const pad = Math.max(1, Math.abs(lo) * 1e-3);
    return [lo - pad, hi + pad];
  }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

/**
 * One curve as runs of [x, y] points. A run breaks where the curve has no value,
 * and at a jump taller than the window whose halfway point is not between its
 * ends: an asymptote, where a steep line would have passed through.
 */
export function traceCurve(curve: Curve, plot: Plot, s: number, [y0, y1]: [number, number]): [number, number][][] {
  const span = y1 - y0;
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  let last: [number, number] | null = null;
  for (const x of sampleXs(plot.x)) {
    const y = curve.at(x, s);
    if (!Number.isFinite(y) || (last && isAsymptote(curve, s, last, [x, y], span))) {
      if (run.length > 1) runs.push(run);
      run = [];
    }
    last = Number.isFinite(y) ? [x, y] : null;
    // Clamped, so a value near an asymptote cannot put a coordinate in the
    // millions into the path; the frame's clip hides the rest.
    if (last) run.push([x, Math.max(y0 - span, Math.min(y1 + span, y))]);
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

function isAsymptote(curve: Curve, s: number, [xa, ya]: [number, number], [xb, yb]: [number, number], span: number): boolean {
  if (Math.abs(yb - ya) <= span) return false;
  const halfway = curve.at((xa + xb) / 2, s);
  return !(halfway >= Math.min(ya, yb) && halfway <= Math.max(ya, yb));
}

/**
 * Tick positions at 1, 2 or 5 times a power of ten, about five to ten of them.
 * Counted rather than stepped: in a window narrower than the float spacing of
 * its values (x from 999 to 999.0000000000001), adding the step to a tick
 * leaves it where it was and the loop would never end. A window too narrow for
 * a label's six significant digits to tell two ticks apart gets none.
 */
export function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 6;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5].find((m) => m * power >= raw) ?? 10) * power;
  // The smallest difference six significant digits show at this magnitude.
  const resolution = 10 ** (Math.floor(Math.log10(Math.max(Math.abs(lo), Math.abs(hi)))) - 5);
  if (!(step >= resolution)) return [];
  const first = Math.ceil(lo / step);
  const count = Math.floor(hi / step) - first + 1;
  if (!(count > 0 && count <= 13)) return [];
  return Array.from({ length: count }, (_, i) => {
    const t = (first + i) * step;
    return Math.abs(t) < step / 1e6 ? 0 : t;
  });
}
