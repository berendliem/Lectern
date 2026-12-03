import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import dynamic from "next/dynamic";
import { MermaidDiagram } from "@/components/recording/MermaidDiagram";
import { protectCurrency } from "@/lib/inline-math";
import { cleanMermaid } from "@/lib/mermaid";

/**
 * The one place markdown rendering is configured. Every surface that shows
 * model-written markdown — notes, chat replies, the study plan — renders
 * through here, so a plugin added once shows up everywhere rather than in
 * whichever component someone remembered to update.
 *
 * Single-dollar inline math stays on, because `$x^2$` is what the models emit.
 * That collides with prices in prose, so `protectCurrency` escapes the dollars
 * that open an amount before remark-math can read a sentence as a formula.
 * Fenced code is left out of that: a `$5` in a code sample or a diagram label is
 * literal text, and an inserted backslash would show up in it.
 */
const FENCED_CODE = /(```[\s\S]*?```)/;

// Model-written markdown is untrusted. An image would be fetched on render,
// so it shows as its alt text (the CSP in next.config.ts is the backstop). A
// link is followed only by a click, but it still should not hand the
// destination this page's URL or rank it.
const UNTRUSTED_DEFAULTS: Components = {
  img: ({ alt }) => <>{alt}</>,
  // Every prop passes through (footnote ids and aria labels live on links)
  // except the hast node, which is no DOM attribute.
  a: (props) => <a {...{ ...props, node: undefined }} rel="noreferrer nofollow" />,
};

// A graph brings mathjs with it, so its code loads only on a page that shows one.
const PlotFigure = dynamic(() => import("@/components/PlotFigure").then((m) => m.PlotFigure));

/**
 * With `figures`, a ```mermaid fence is a diagram and a ```plot fence a graph,
 * instead of their source shown as code. A surface opts in where the model was
 * told it may draw: a chat reply, a flashcard, a quiz question. A diagram
 * cleanMermaid rejects shows nothing, as one that fails to parse does.
 */
const FIGURES: Components = {
  pre({ node, ...props }) {
    const code = node?.children[0];
    const classes = code?.type === "element" ? code.properties.className : undefined;
    const language = Array.isArray(classes) ? classes.find((c) => c === "language-mermaid" || c === "language-plot") : undefined;
    if (code?.type !== "element" || !language) return <pre {...props} />;
    const text = code.children.map((child) => (child.type === "text" ? child.value : "")).join("");
    if (language === "language-plot") return <PlotFigure source={text} />;
    const source = cleanMermaid(text);
    return source ? <MermaidDiagram source={source} /> : null;
  },
};

export function Markdown({
  children,
  components,
  figures = false,
}: {
  children: string;
  components?: Components;
  figures?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{ ...UNTRUSTED_DEFAULTS, ...(figures ? FIGURES : {}), ...components }}
    >
      {children
        .split(FENCED_CODE)
        .map((part, i) => (i % 2 === 1 ? part : protectCurrency(part)))
        .join("")}
    </ReactMarkdown>
  );
}
