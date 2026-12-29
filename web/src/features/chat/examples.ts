import demoQuestions from "../../demo/sample-questions.json";

/** Example questions shown on the empty chat screen (tuned to the seeded demo corpus). */
const EXAMPLES = [
  "How many vacation days do new employees get?",
  "What is the on-call escalation policy?",
  "How do I rotate an API key?",
  "Compare the parental leave policy and the sabbatical policy",
];

/** The GitHub Pages demo shows its curated questions, whose answers were recorded from the real pipeline. */
export const EXAMPLE_QUESTIONS: string[] = import.meta.env.VITE_DEMO === "1" ? demoQuestions.chips : EXAMPLES;
