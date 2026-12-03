import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Loadable from "next/dist/shared/lib/loadable.shared-runtime";
import { Markdown } from "@/components/Markdown";
import { PlotFigure } from "@/components/PlotFigure";

const render = (markdown: string) => renderToStaticMarkup(createElement(Markdown, null, markdown));

test("inline LaTeX renders as math rather than literal dollar signs", () => {
  const html = render("Einstein wrote $E = mc^2$ on the board.");
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /\$E = mc\^2\$/);
});

test("a displayed equation renders as a math block", () => {
  const html = render("$$\n\\int_0^1 x^2 dx\n$$");
  assert.match(html, /katex-display/);
});

test("prices in prose are left alone", () => {
  const html = render("The textbook costs $5 and the reader costs $10.");
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /\$5/);
  assert.match(html, /\$10/);
});

test("a coefficient is still math, even though it opens on a digit", () => {
  const html = render("Solve $5x^2 = 20$ for x.");
  assert.match(html, /class="katex"/);
});

test("tables still render, so adding math did not cost us GFM", () => {
  const html = render("| a | b |\n| - | - |\n| 1 | 2 |");
  assert.match(html, /<table>/);
});

test("a dollar amount inside fenced code is left exactly as written", () => {
  const html = render("```mermaid\nflowchart TD\n  A[Buy for $5] --> B[Sell for $10]\n```");
  assert.match(html, /Buy for \$5\]/);
  assert.doesNotMatch(html, /\\\$5/);
});

test("without figures, a plot fence is shown as code", () => {
  const html = render("```plot\ny = x^2\n```");
  assert.match(html, /<pre><code class="language-plot">/);
});

test("with figures, a plot fence draws its graph, a mermaid fence is not code, and other code still is", async () => {
  // Outside a Next server, next/dynamic is Next's loadable shim: once its
  // imports are preloaded, a static render draws the graph in place.
  await Loadable.preloadAll();
  const figures = (markdown: string) => renderToStaticMarkup(Markdown({ children: markdown, figures: true }));
  const plot = figures("```plot\ny = x^2\n```");
  assert.doesNotMatch(plot, /<pre>/);
  assert.match(plot, /<svg[^>]*aria-label="Graph of y = x\^2, x from -5 to 5"/);
  assert.doesNotMatch(figures("```mermaid\nflowchart TD\n  A --> B\n```"), /<pre>/);
  assert.match(figures("```python\nprint(1)\n```"), /<pre><code class="language-python">/);
});

test("a graph draws as an SVG figure, with a slider when it has one", () => {
  const html = renderToStaticMarkup(createElement(PlotFigure, { source: "y = a*x^2\nslider a from -1 to 1\npoint (1, 0)" }));
  assert.match(html, /<svg[^>]*role="img"[^>]*aria-label="Graph of y = a\*x\^2/);
  assert.match(html, /<polyline/);
  assert.match(html, /<circle/);
  assert.match(html, /type="range"/);
  assert.match(html, /a = -1/);
});

test("a graph that does not parse says so instead of drawing", () => {
  const html = renderToStaticMarkup(createElement(PlotFigure, { source: "y = evaluate(\"1\")" }));
  assert.doesNotMatch(html, /<svg/);
  assert.match(html, /couldn&#x27;t be drawn/);
});
