import { describe, expect, it } from "vitest";
import { rankEntries } from "./pickPath";

const e = (name: string, dir = true) => ({ name, dir });

describe("rankEntries", () => {
  it("puts prefix matches before substring matches", () => {
    const list = [e("deco"), e("code"), e("Codex"), e("notes.md", false)];
    expect(rankEntries(list, "co").map((x) => x.name)).toEqual(["code", "Codex", "deco"]);
  });

  it("hides dot-entries until the filter starts with a dot", () => {
    const list = [e(".config"), e("code")];
    expect(rankEntries(list, "").map((x) => x.name)).toEqual(["code"]);
    expect(rankEntries(list, ".co").map((x) => x.name)).toEqual([".config"]);
  });

  it("lists folders before files without a filter", () => {
    expect(rankEntries([e("a.png", false), e("z")], "").map((x) => x.name)).toEqual(["z", "a.png"]);
  });
});
