import { test } from "node:test";
import assert from "node:assert/strict";
import { ZodError } from "zod";
import { figuresDraw, generatedFlashcardsSchema, generatedQuizSchema, rewrittenFlashcardSchema } from "@/lib/figures";

const GOOD_PLOT = "```plot\ny = x^2\n```";
const BAD_PLOT = "```plot\nx from -pi to pi\ny = sin(x)\n```";
const GOOD_MERMAID = "```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```";
const BAD_MERMAID = '```mermaid\nflowchart TD\n  A@{ img: "https://example.com/x.png" } --> B\n```';

test("text without figures, and figures that draw, pass", () => {
  assert.ok(figuresDraw(undefined));
  assert.ok(figuresDraw("Just $x^2$ and\n\n```python\nprint(1)\n```"));
  assert.ok(figuresDraw(`Drag a.\n\n${GOOD_PLOT}`));
  assert.ok(figuresDraw(GOOD_MERMAID));
});

test("a graph or a diagram that would not draw fails, wherever it sits", () => {
  assert.equal(figuresDraw(`Look:\n\n${BAD_PLOT}`), false);
  assert.equal(figuresDraw(BAD_MERMAID), false);
  assert.equal(figuresDraw(`${GOOD_PLOT}\n\nand\n\n${BAD_PLOT}`), false);
  // The language is the info string's first word, as react-markdown reads it.
  assert.equal(figuresDraw("```plot a parabola\ny = k * x\n```"), false);
  assert.ok(figuresDraw("```plotly\nnot a plot\n```"));
});

test("generated flashcards drop a card whose figure would not draw", async () => {
  const parsed = await generatedFlashcardsSchema.parseAsync({
    flashcards: [
      { prompt: `Drag a.\n\n${GOOD_PLOT}`, idealExplanation: "It is flat at a = 1." },
      { prompt: "What is the period of sin?", idealExplanation: `2pi.\n\n${BAD_PLOT}` },
    ],
  });
  assert.deepEqual(
    parsed.flashcards.map((card) => card.idealExplanation),
    ["It is flat at a = 1."]
  );
});

test("a set where every card's figure fails is a malformed response", async () => {
  await assert.rejects(
    generatedFlashcardsSchema.parseAsync({ flashcards: [{ prompt: BAD_PLOT, idealExplanation: "x" }] }),
    ZodError
  );
});

test("generated questions drop one whose explanation's figure would not draw", async () => {
  const parsed = await generatedQuizSchema.parseAsync({
    questions: [
      { type: "SHORT_ANSWER", prompt: "Why?", correctAnswer: "Because", explanation: BAD_MERMAID },
      { type: "SHORT_ANSWER", prompt: `Where is it zero?\n\n${GOOD_PLOT}`, correctAnswer: "x = 0" },
    ],
  });
  assert.deepEqual(
    parsed.questions.map((question) => question.correctAnswer),
    ["x = 0"]
  );
});

test("a rewritten card with a broken figure is a malformed response", async () => {
  await assert.rejects(rewrittenFlashcardSchema.parseAsync({ prompt: BAD_PLOT, idealExplanation: "x" }), ZodError);
  assert.ok(await rewrittenFlashcardSchema.parseAsync({ prompt: GOOD_PLOT, idealExplanation: "x" }));
});

test("a fence counts exactly when markdown would draw it", () => {
  const bad = "x from -pi to pi\ny = x";
  // Fences markdown draws: CRLF, a space before the language, tildes, indented, quoted, unclosed.
  for (const markdown of [
    `\`\`\`plot\r\n${bad.replace("\n", "\r\n")}\r\n\`\`\``,
    `\`\`\` plot\n${bad}\n\`\`\``,
    `~~~plot\n${bad}\n~~~`,
    `  \`\`\`plot\n${bad}\n  \`\`\``,
    `> \`\`\`plot\n> ${bad.replace("\n", "\n> ")}\n> \`\`\``,
    `\`\`\`plot\n${bad}`,
  ]) {
    assert.equal(figuresDraw(markdown), false, JSON.stringify(markdown));
  }
  // Text markdown never draws: an indented code block, backticks inside a line.
  assert.ok(figuresDraw(`    \`\`\`plot\n    ${bad}\n    \`\`\``));
  assert.ok(figuresDraw(`use \`\`\`plot ${bad} \`\`\` here`));
});

test("a question that puts a figure where none is drawn is dropped", async () => {
  const keep = { type: "SHORT_ANSWER", prompt: "Kept?", correctAnswer: "yes" };
  const parsed = await generatedQuizSchema.parseAsync({
    questions: [
      keep,
      { type: "CLOZE", prompt: `The {{vertex}} is here:\n\n${GOOD_PLOT}`, correctAnswer: "vertex" },
      { type: "MULTIPLE_CHOICE", prompt: "Which?", correctAnswer: "A", options: ["A", `B\n\n${GOOD_PLOT}`] },
    ],
  });
  assert.deepEqual(
    parsed.questions.map((question) => question.prompt),
    ["Kept?"]
  );
});
