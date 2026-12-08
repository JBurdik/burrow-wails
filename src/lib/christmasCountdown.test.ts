import { expect, test } from "vitest";
import { christmasCountdown } from "./christmasCountdown";

test("christmasCountdown", () => {
  expect(christmasCountdown(new Date(2026, 11, 8, 23, 59))).toBe("16 days to Christmas 🎄");
  expect(christmasCountdown(new Date(2026, 11, 23, 8))).toBe("Christmas Eve is tomorrow! 🎄");
  expect(christmasCountdown(new Date(2026, 11, 24))).toBe("Merry Christmas! 🎄");
  expect(christmasCountdown(new Date(2026, 11, 26, 23))).toBe("Merry Christmas! 🎄");
  expect(christmasCountdown(new Date(2026, 11, 27))).toBe("362 days to Christmas 🎄");
  expect(christmasCountdown(new Date(2027, 2, 1))).toBe("298 days to Christmas 🎄"); // across DST start
});
