import { describe, expect, it } from "vitest";
import { TAG_PALETTE, defaultTagColor, filterRepoIds, liveFilter, normalizeTag } from "./projectTags";
import type { Workspace } from "@/stores/workspace";

const ws = (id: number, tags?: string[], parent_id?: number) =>
  ({ id, name: `w${id}`, path: `/w${id}`, created_at: 0, last_opened: null, sort_order: 0, parent_id, tags }) as Workspace;

describe("projectTags", () => {
  it("normalizes like Go", () => {
    expect(normalizeTag("  Work ")).toBe("work");
    expect(normalizeTag("a-very-long-tag-name-over-24-chars")).toBe("a-very-long-tag-name-ove");
  });

  it("hashes a stable palette colour", () => {
    expect(defaultTagColor("work")).toBe(defaultTagColor("work"));
    expect(TAG_PALETTE).toContain(defaultTagColor("work"));
  });

  it("a tag filter lets through repo roots carrying it", () => {
    const list = [ws(1, ["work"]), ws(2, ["home"]), ws(3, undefined, 1), ws(4, ["work", "home"])];
    expect([...filterRepoIds({ tag: "work" }, list)!]).toEqual([1, 4]);
    expect([...filterRepoIds({ repo: 2 }, list)!]).toEqual([2]);
    expect(filterRepoIds(null, list)).toBeNull();
  });

  it("a stale filter reads as all", () => {
    const list = [ws(1, ["work"])];
    expect(liveFilter({ tag: "gone" }, list)).toBeNull();
    expect(liveFilter({ repo: 9 }, list)).toBeNull();
    expect(liveFilter({ tag: "work" }, list)).toEqual({ tag: "work" });
  });
});
