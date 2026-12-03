// ⌘ key hints (threadbear's, plan 013 §5): holding ⌘ alone shows each tagged
// button's live shortcut beside it. Buttons opt in with `data-keyhint="<keymap id>"`;
// KeyHints.vue does the listening and drawing, this file the pure placement.

export interface HintRect { left: number; top: number; right: number; bottom: number }
export interface Hint { keys: string; x: number; y: number }

// The keymap's named keys, as a key cap shows them.
const NAMED: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "↵", Escape: "Esc", Backspace: "⌫" };

export function displayKeys(sc: string): string {
  return sc.replace(/ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Enter|Escape|Backspace/g, (k) => NAMED[k]);
}

const BADGE_H = 16;
const BADGE_W = 34; // a typical "⌘⇧O" badge; only used to keep it inside the window

/**
 * Where each badge goes: centred under its button, overlapping the bottom edge a little.
 * A target off screen or without size (v-show'd, collapsed) or without a binding gets none.
 */
export function placeHints(targets: { rect: HintRect; keys: string }[], vw: number, vh: number): Hint[] {
  const out: Hint[] = [];
  for (const { rect: r, keys } of targets) {
    if (!keys || r.right <= r.left || r.bottom <= r.top) continue;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    const x = Math.min(Math.max((r.left + r.right) / 2, BADGE_W / 2), vw - BADGE_W / 2);
    const below = r.bottom - 4;
    // Too close to the bottom edge: put it over the button's top instead.
    const y = below + BADGE_H > vh ? Math.max(0, r.top - BADGE_H + 4) : below;
    out.push({ keys: displayKeys(keys), x, y });
  }
  return out;
}
