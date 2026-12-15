import type { Card, GhItem } from "../../../src/types";

/** What a session is told when it is started from a task card or a GitHub Project item. */
export const cardPrompt = (c: Card) =>
  `Work on task card ${c.id} (${c.file}). Follow this repo's CLAUDE.md task workflow: claim it, implement, run the gates, and leave it in review.`;
export const ghPrompt = (g: GhItem) =>
  `Work on ${g.url}. Read the issue and its acceptance criteria, implement it, run the gates, and open a draft PR (or report back here if it is not code).`;
