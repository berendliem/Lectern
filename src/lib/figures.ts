import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cleanMermaid } from "@/lib/mermaid";
import { parsePlot } from "@/lib/plot";
import { flashcardsResponseSchema, quizResponseSchema, updateFlashcardSchema } from "@/lib/validation";

/**
 * Markdown checks a figure only when it draws one, so without this a card
 * whose graph never draws is saved anyway, and asks the student to drag a
 * slider over "This graph couldn't be drawn" every time it comes up. These
 * wrap the generated-card schemas for the routes that save model output. They
 * live apart from validation.ts, which a client component imports, so the
 * plot parser and mathjs stay out of that bundle.
 */

// The parser and plugins Markdown renders with, so a fence counts here exactly
// when it would draw there: tildes, indents, CRLF and an unclosed fence included.
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

type Node = { type: string; lang?: string | null; value?: string; children?: Node[] };
type Figure = { language: "plot" | "mermaid"; source: string };

function collect(node: Node, found: Figure[]): Figure[] {
  if (node.type === "code" && (node.lang === "plot" || node.lang === "mermaid")) {
    found.push({ language: node.lang, source: node.value ?? "" });
  }
  for (const child of node.children ?? []) collect(child, found);
  return found;
}

function figuresIn(markdown: string | undefined): Figure[] {
  return markdown ? collect(parser.parse(markdown) as Node, []) : [];
}

/** True when every plot and mermaid fence in the text would draw. */
export function figuresDraw(markdown: string | undefined): boolean {
  return figuresIn(markdown).every(({ language, source }) =>
    language === "plot" ? parsePlot(source) !== null : cleanMermaid(source) !== null
  );
}

/** True when the text carries no figure, for a field that never draws one and would show its source. */
const noFigure = (text: string) => figuresIn(text).length === 0;

/** Generated flashcards less any whose figure would not draw. None left is a malformed response. */
export const generatedFlashcardsSchema = flashcardsResponseSchema
  .transform((response) => ({
    ...response,
    flashcards: response.flashcards.filter((card) => figuresDraw(card.prompt) && figuresDraw(card.idealExplanation)),
  }))
  .refine((response) => response.flashcards.length > 0, "every card carried a figure that would not draw");

/**
 * Generated questions less any whose figure would not draw, or that puts one
 * where none is drawn: a cloze prompt, an option, an answer. None left is a
 * malformed response.
 */
export const generatedQuizSchema = quizResponseSchema
  .transform((response) => ({
    ...response,
    questions: response.questions.filter(
      (question) =>
        figuresDraw(question.prompt) &&
        figuresDraw(question.explanation) &&
        (question.type !== "CLOZE" || noFigure(question.prompt)) &&
        noFigure(question.correctAnswer) &&
        (question.type !== "MULTIPLE_CHOICE" || question.options.every(noFigure))
    ),
  }))
  .refine((response) => response.questions.length > 0, "every question carried a figure that would not draw");

/** One rewritten card: with a single card there is nothing to keep, so a broken figure is a malformed response. */
export const rewrittenFlashcardSchema = updateFlashcardSchema.refine(
  (card) => figuresDraw(card.prompt) && figuresDraw(card.idealExplanation),
  "the card carried a figure that would not draw"
);
