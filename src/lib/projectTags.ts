/**
 * Project tags: names live on the repo root's `workspaces.tags` (Go, SQLite,
 * shared with the phone); a tag's colour is global — hashed into the palette
 * unless overridden in config.json `tagColors` (Project Config → Tags).
 */
import { ref, watch } from "vue";
import { followConfig, getConfig, setConfig } from "@/lib/config";
import type { Workspace } from "@/stores/workspace";

export const TAG_PALETTE = [
  "#e5484d", "#f76b15", "#ffb224", "#f5d90a", "#99d52a", "#46a758", "#12a594", "#05a2c2",
  "#0090ff", "#3e63dd", "#6e56cf", "#8e4ec6", "#ab4aba", "#d6409f", "#e93d82", "#8d8d8d",
];

/** Same rule as Go's normalizeTags: trimmed, lowercase, ≤ 24 characters. */
export function normalizeTag(s: string): string {
  return [...s.trim().toLowerCase()].slice(0, 24).join("").trim();
}

export function defaultTagColor(tag: string): string {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) | 0;
  return TAG_PALETTE[Math.abs(h) % TAG_PALETTE.length];
}

const COLORS_KEY = "tagColors";
const overrides = ref<Record<string, string>>({});
followConfig([COLORS_KEY], () => (overrides.value = getConfig<Record<string, string>>(COLORS_KEY, {})));

export function tagColor(tag: string): string {
  return overrides.value[tag] ?? defaultTagColor(tag);
}

/** null = back to the hashed colour. */
export function setTagColor(tag: string, color: string | null) {
  const next = { ...overrides.value };
  if (color && color !== defaultTagColor(tag)) next[tag] = color;
  else delete next[tag];
  overrides.value = next;
  setConfig(COLORS_KEY, next);
}

/** Every tag in use, alphabetically. */
export function allTags(workspaces: readonly Workspace[]): string[] {
  return [...new Set(workspaces.flatMap((w) => w.tags ?? []))].sort();
}

/** One filter at a time: a project or a tag. */
export type ProjectFilter = { repo: number } | { tag: string } | null;

/** The repo ids a filter lets through; null = everything. */
export function filterRepoIds(f: ProjectFilter, workspaces: readonly Workspace[]): Set<number> | null {
  if (!f) return null;
  if ("repo" in f) return new Set([f.repo]);
  return new Set(workspaces.filter((w) => !w.parent_id && w.tags?.includes(f.tag)).map((w) => w.id));
}

/** A filter whose project or tag is gone reads as "all". */
export function liveFilter(f: ProjectFilter, workspaces: readonly Workspace[]): ProjectFilter {
  if (!f) return null;
  if ("repo" in f) return workspaces.some((w) => w.id === f.repo && !w.parent_id) ? f : null;
  return allTags(workspaces).includes(f.tag) ? f : null;
}

/** localStorage form: `{"repo":3}` / `{"tag":"work"}`; a bare number is the phone's old repo id. */
export function loadFilter(key: string): ProjectFilter {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (typeof v === "number" && v > 0) return { repo: v };
    if (v && typeof v.repo === "number") return { repo: v.repo };
    if (v && typeof v.tag === "string") return { tag: v.tag };
  } catch {}
  return null;
}

export function saveFilter(key: string, f: ProjectFilter) {
  if (f) localStorage.setItem(key, JSON.stringify(f));
  else localStorage.removeItem(key);
}

/** The desktop Sidebar's filter, remembered across restarts. Module state so
 *  Spotlight can set it: picking a project there narrows the Sidebar to it. */
const SIDEBAR_FILTER_KEY = "burrow.sidebar.filter";
export const sidebarFilter = ref<ProjectFilter>(typeof localStorage === "undefined" ? null : loadFilter(SIDEBAR_FILTER_KEY));
watch(sidebarFilter, (f) => saveFilter(SIDEBAR_FILTER_KEY, f));
