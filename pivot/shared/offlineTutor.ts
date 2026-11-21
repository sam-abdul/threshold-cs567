// Offline Socratic questions, used when no API key is configured, when the
// model call fails, or when the guardrail rejects the model's replies twice.
// Questions are graduated: each follow-up on the same error gives a little more
// direction, but none of them states the fix or contains code.

import type { HintRequest } from "./types";

type Ladder = (line: string, detail: string) => string[];

const LADDERS: Record<string, Ladder> = {
  IndexError: (line) => [
    `Line ${line} reads an item from a list by its position. On the very last pass through the loop, which position does it ask for, and does the list have an item there?`,
    `If a list has 3 items, which positions can you read from it? Compare that with the numbers your loop on line ${line} produces.`,
    `Try printing the loop variable just before line ${line}. Which value appears right before the error?`,
  ],
  KeyError: (line, key) => [
    `Python could not find the key ${key || "it was looking for"} on line ${line}. The first time a new item shows up, what is already stored for it in the dictionary?`,
    `Before line ${line} runs for a brand-new item, does the dictionary have an entry for it yet? What should happen the first time you see an item?`,
    `Compare the exact key being looked up on line ${line} with the keys the dictionary actually contains. Are they spelled and capitalized the same way?`,
  ],
  TypeError: (line) => [
    `On line ${line}, what type is each value being joined with +? Can Python join those two types directly?`,
    `Which value on line ${line} is a number, and which are text? What could you do so they are all the same type before joining them?`,
    `Try printing type() of each value used on line ${line}. Which one is different from the others?`,
  ],
  NameError: (line) => [
    `Line ${line} uses a name Python does not recognize. Where in your program is that name created, and is it spelled the same way there?`,
  ],
  SyntaxError: (line) => [
    `Python could not read line ${line}. Look at the punctuation on that line and the one before it. Is anything missing, like a colon, bracket, or quote?`,
  ],
  ZeroDivisionError: (line) => [
    `Line ${line} divides by something that turned out to be zero. Where does that value come from, and when could it be zero?`,
  ],
  AttributeError: (line) => [
    `On line ${line}, what type of value are you calling that method on? Does that type have the method?`,
  ],
  Timeout: () => [
    `Your program ran for a long time without finishing. Is there a loop whose condition never becomes false? What changes on each pass?`,
  ],
};

const NO_ERROR = [
  "Your program runs without crashing. Which check is still failing, and what result did you expect from that function?",
  "Pick one failing check. If you call that function yourself with the same input, what does it return, and how is that different from what the check expects?",
];

const NOT_RUN = "Press Run to see what your program does right now. What do you expect it to print, and what does it print instead?";

export function offlineHint(req: HintRequest, followUp: number): string {
  const q = question(req, followUp);
  return req.trigger === "proactive" ? `I noticed this error keeps coming back. ${q}` : q;
}

function question(req: HintRequest, followUp: number): string {
  const err = req.lastError;
  if (!err) {
    // Only say the checks pass when the last run actually showed it.
    const last = req.history.at(-1);
    if (!last) return NOT_RUN;
    if (last.checksTotal > 0 && last.checksPassed === last.checksTotal)
      return "All the checks pass. Can you explain in your own words what was wrong and how you fixed it?";
    return NO_ERROR[Math.min(followUp, NO_ERROR.length - 1)];
  }
  const ladder = LADDERS[err.type];
  const line = err.line != null ? String(err.line) : "where the error happened";
  if (!ladder) {
    return `Read the last line of the error: ${err.type}. What does it tell you about line ${line}, and which value there might not be what you expect?`;
  }
  const steps = ladder(line, err.message);
  return steps[Math.min(followUp, steps.length - 1)];
}
