// Run: npx tsx "src/app/(app)/news/newsDay.test.ts"
import assert from "node:assert/strict";
import { newsDay } from "./NewsStory";

const now = new Date(2026, 2, 1, 0, 30);
assert.equal(newsDay(new Date(2026, 2, 1, 0, 0), now), "Today");
assert.equal(newsDay(new Date(2026, 1, 28, 23, 59), now), "Yesterday");
assert.equal(newsDay(new Date(2026, 1, 28, 0, 0), now), "Yesterday");
assert.equal(newsDay(new Date(2026, 1, 27, 23, 59), now), "Earlier");
assert.equal(newsDay(new Date(0), now), "Earlier"); // no date
console.log("newsDay ok");
