import assert from "node:assert/strict";
import test from "node:test";
import { displayClock, displayDay, displayTime } from "../display-time.ts";

test("local calendar rolls over at 16:00 UTC without a zone label", () => {
  assert.equal(displayDay("2026-12-31T15:59:59Z"), "2026-12-31");
  const midnight = "2026-12-31T16:00:00Z";
  assert.equal(displayDay(midnight), "2027-01-01");
  assert.equal(displayClock(new Date(midnight)), "00:00:00");
  assert.equal(displayTime(midnight), "Jan 1, 2027, 12:00 AM");
  assert.equal(displayTime("2027-01-01T00:00:00+08:00"), displayTime(midnight));
});

test("missing and invalid timestamps use a placeholder", () => {
  assert.equal(displayTime(null), "\u2014");
  assert.equal(displayTime("invalid"), "\u2014");
});
