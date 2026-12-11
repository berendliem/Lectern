import { test } from "node:test";
import assert from "node:assert/strict";
import { fitY, parsePlot, ticks, traceCurve } from "@/lib/plot";

test("a figure with every kind of line parses", () => {
  const plot = parsePlot(
    "y = (x - a)^2\nx from -3 to 3\ny from -1 to 9\npoint (1, 0)\nvector (2, 1)\nslider a from -2 to 2"
  );
  assert.ok(plot);
  assert.deepEqual(plot.curves.map((c) => c.label), ["y = (x - a)^2"]);
  assert.deepEqual(plot.x, [-3, 3]);
  assert.deepEqual(plot.y, [-1, 9]);
  assert.deepEqual(plot.points, [[1, 0]]);
  assert.deepEqual(plot.vectors, [[2, 1]]);
  assert.deepEqual(plot.slider, { name: "a", min: -2, max: 2 });
  assert.equal(plot.curves[0].at(3, 1), 4);
});

test("a slider may come after the curve that uses it, and spacing is loose", () => {
  const plot = parsePlot("  y=a*x  \n\nslider a from 0 to 2\npoint(1,1)");
  assert.ok(plot);
  assert.equal(plot.curves[0].at(2, 1.5), 3);
});

test("the x window defaults to -5 to 5", () => {
  assert.deepEqual(parsePlot("y = x")?.x, [-5, 5]);
});

test("one line it does not know drops the whole figure", () => {
  assert.equal(parsePlot("y = x^2\ntitle: a parabola"), null);
  assert.equal(parsePlot("y = x^2\n<script>alert(1)</script>"), null);
});

test("only school arithmetic is allowed in a curve", () => {
  for (const expression of [
    'evaluate("1")',
    "import({})",
    'config({number: "BigNumber"})',
    "stirlingS2(5000, 2500)",
    "bellNumbers(400)",
    "x!",
    "f(x) = x",
    "a = 3",
    "[1, 2]",
    "x.constructor",
    "x > 1 ? 1 : 0",
  ]) {
    assert.equal(parsePlot(`y = ${expression}`), null, expression);
  }
  assert.ok(parsePlot("y = sqrt(abs(x)) + sin(pi * x) - log(e) + exp(-x^2) / 2"));
});

test("a symbol nobody defined drops the figure", () => {
  assert.equal(parsePlot("y = k * x"), null);
  assert.ok(parsePlot("y = k * x\nslider k from 0 to 1"));
});

test("malformed ranges, sliders and sizes are refused", () => {
  assert.equal(parsePlot("y = x\nx from 3 to 1"), null);
  assert.equal(parsePlot("y = x\nx from 0 to 5000"), null);
  assert.equal(parsePlot("y = x\nslider x from 0 to 1"), null);
  assert.equal(parsePlot("y = a*x + b\nslider a from 0 to 1\nslider b from 0 to 1"), null);
  assert.equal(parsePlot(Array.from({ length: 5 }, (_, i) => `y = x + ${i}`).join("\n")), null);
  assert.equal(parsePlot(Array.from({ length: 9 }, (_, i) => `point (${i}, 0)`).join("\n")), null);
  assert.equal(parsePlot(`y = ${"x + ".repeat(40)}x`), null);
  assert.equal(parsePlot("y = x\n" + " ".repeat(800)), null);
  assert.equal(parsePlot(42), null);
});

test("a curve with no value anywhere in view, or nothing to draw, is no figure", () => {
  assert.equal(parsePlot("y = sqrt(x)\nx from -5 to -1"), null);
  assert.equal(parsePlot("x from 0 to 1"), null);
  assert.equal(parsePlot(""), null);
});

test("an asymptote breaks the curve instead of drawing a vertical line", () => {
  const plot = parsePlot("y = 1/x")!;
  const window = fitY(plot);
  const runs = traceCurve(plot.curves[0], plot, 0, window);
  assert.equal(runs.length, 2);
  assert.ok(runs[0].every(([x]) => x < 0));
  assert.ok(runs[1].every(([x]) => x > 0));
  // Clamped near the asymptote, so no coordinate runs away from the frame.
  const span = window[1] - window[0];
  assert.ok(runs.flat().every(([, y]) => y >= window[0] - span && y <= window[1] + span));
});

test("the fitted window ignores a spike and keeps the marks in view", () => {
  const [lo, hi] = fitY(parsePlot("y = 1/x\npoint (1, 3)")!);
  assert.ok(hi - lo < 100, `window ${lo}..${hi}`);
  assert.ok(lo < 3 && hi > 3);
  assert.deepEqual(fitY(parsePlot("y = 2")!), [1, 3]);
  assert.deepEqual(fitY(parsePlot("y = x\ny from -1 to 1")!), [-1, 1]);
});

test("a steep line through a tight window is drawn, not mistaken for an asymptote", () => {
  const plot = parsePlot("y = 100*x\ny from -1 to 1")!;
  const runs = traceCurve(plot.curves[0], plot, 0, plot.y!);
  assert.equal(runs.length, 1);
});

test("tan breaks at each asymptote in view", () => {
  const plot = parsePlot("y = tan(x)\nx from -3 to 3")!;
  assert.equal(traceCurve(plot.curves[0], plot, 0, fitY(plot)).length, 3);
});

test("a curve undefined at the slider's middle is still drawn", () => {
  const plot = parsePlot("y = x^2 / a\nslider a from -1 to 1");
  assert.ok(plot);
  assert.equal(plot.curves[0].at(2, 0.5), 8);
});

test("a window too tall for floats falls back to the default", () => {
  assert.deepEqual(fitY(parsePlot("y = 1e308 * x")!), [-5, 5]);
});

test("the slider cannot shadow e or i", () => {
  assert.equal(parsePlot("y = e*x\nslider e from 0 to 1"), null);
  assert.equal(parsePlot("y = i*x\nslider i from 0 to 1"), null);
});

test("the fitted window covers the slider's whole range", () => {
  const [lo, hi] = fitY(parsePlot("y = a\nslider a from -4 to 4")!);
  assert.ok(lo < -4 && hi > 4);
});

test("ticks step by 1, 2 or 5 times a power of ten", () => {
  assert.deepEqual(ticks(-5, 5), [-4, -2, 0, 2, 4]);
  assert.deepEqual(ticks(0, 6), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ticks(-30, 70), [-20, 0, 20, 40, 60]);
  assert.deepEqual(ticks(0, 1).length, 6);
});

test("a window too narrow for its own numbers gets no ticks rather than repeated labels", () => {
  for (const [lo, hi] of [[999, 999.0000000000001], [1e15, 1e15 + 0.01], [0, 1e-13], [1, 1.0000000000000002], [1000, 1000.001]]) {
    const labels = ticks(lo, hi).map((t) => Number(t.toPrecision(6)));
    assert.ok(labels.length <= 13, `${lo}..${hi}`);
    assert.equal(new Set(labels).size, labels.length, `${lo}..${hi}: ${labels}`);
  }
  assert.deepEqual(ticks(999, 999.0000000000001), []);
  assert.equal(ticks(0, 1e-13).length, 6);
  assert.deepEqual(ticks(2, 2), []);
  assert.ok(parsePlot("y = x\nx from 0 to 0.0000000000001"));
});

test("a comment cannot carry text into the curve's label", () => {
  assert.equal(parsePlot("y = x # the answer is B"), null);
  assert.equal(parsePlot('y = x + 0 * "1"'), null);
});

test("a second range for the same axis drops the figure", () => {
  assert.equal(parsePlot("y = x\nx from 0 to 1\nx from 0 to 2"), null);
  assert.ok(parsePlot("y = x\nx from 0 to 1\ny from 0 to 2"));
});

test("a curve defined only between coarse samples is still drawn", () => {
  assert.ok(parsePlot("y = sqrt(0.01 - (x - 0.2)^2)"));
});

test("a flat curve far from zero still gets a window with height", () => {
  for (const expression of ["10^16", "6.022*10^23", "10^17 + 0*x"]) {
    const [lo, hi] = fitY(parsePlot(`y = ${expression}`)!);
    assert.ok(hi > lo, `${expression}: ${lo}..${hi}`);
  }
});

test("a flat curve far from zero keeps ticks that label its value", () => {
  for (const expression of ["1000", "10^5", "10^7", "6.022*10^23"]) {
    const [lo, hi] = fitY(parsePlot(`y = ${expression}`)!);
    assert.ok(ticks(lo, hi).length > 0, expression);
  }
  assert.ok(ticks(950000, 950030).length > 0);
});
