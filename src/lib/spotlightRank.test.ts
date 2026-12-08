import { describe, expect, it } from "vitest";
import { bestScore, matchScore, parseScope } from "./spotlightRank";

describe("matchScore", () => {
  it("ranks prefix > word start > substring > fuzzy", () => {
    const prefix = matchScore("bur", "Burrow")!;
    const word = matchScore("bur", "Run burrow")!;
    const inner = matchScore("bur", "Arbury")!;
    const fuzzy = matchScore("brw", "Burrow")!;
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inner);
    expect(inner).toBeGreaterThan(fuzzy);
  });

  it("rejects text missing a query character", () => {
    expect(matchScore("xyz", "Burrow")).toBeNull();
  });

  it("weights description fields below the title", () => {
    expect(bestScore("bur", ["Run Claude", "burrow"])!).toBeLessThan(bestScore("bur", ["Burrow"])!);
  });
});

describe("parseScope", () => {
  it("reads the prefix and trims the term", () => {
    expect(parseScope("> archive")).toEqual({ scope: "commands", term: "archive" });
    expect(parseScope("#work")).toEqual({ scope: "tags", term: "work" });
    expect(parseScope("@fix")).toEqual({ scope: "threads", term: "fix" });
    expect(parseScope("/main.go")).toEqual({ scope: "files", term: "main.go" });
    expect(parseScope("plain")).toEqual({ scope: null, term: "plain" });
  });
});
