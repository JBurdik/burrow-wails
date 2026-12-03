// Archive flight (threadbear's, plan 013 §6): archiving / snoozing the open
// thread flies a ghost of its page into the Sidebar heading it went to.
// A plain rounded rect with the title, animated with the Web Animations API.
import { nextTick } from "vue";

export interface FlightRect { left: number; top: number; width: number; height: number }

const visible = (r: FlightRect | null | undefined): r is FlightRect => !!r && r.width > 0 && r.height > 0;

/**
 * Where the ghost lands: the heading if it is on screen inside the sidebar's
 * visible box, else a thin strip at the sidebar's bottom edge, else (sidebar
 * hidden) the window's bottom-left corner.
 */
export function flightTarget(heading: FlightRect | null, sidebar: FlightRect | null, vw: number, vh: number): FlightRect {
  if (visible(sidebar)) {
    const sBottom = sidebar.top + sidebar.height;
    if (visible(heading) && heading.top >= sidebar.top && heading.top + heading.height <= sBottom) return heading;
    return { left: sidebar.left + 8, top: sBottom - 24, width: Math.max(sidebar.width - 16, 1), height: 20 };
  }
  return { left: 8, top: Math.max(vh - 28, 0), width: Math.min(160, vw), height: 20 };
}

const DURATION_MS = 350;

/**
 * Fly the open thread's page into its Sidebar heading. Call it *before* the
 * state change: the source is measured now, the heading after the next render
 * (Archived / Snoozed may only appear once the thread is in it).
 */
export async function flyToShelf(opts: {
  title: string;
  source: Element | null;
  sidebar: Element | null;
  heading: () => Element | null;
}): Promise<void> {
  if (!opts.source || typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const from = opts.source.getBoundingClientRect();
  if (!from.width || !from.height) return;
  const ghost = document.createElement("div");
  ghost.className = "archive-flight-ghost";
  ghost.textContent = opts.title;
  Object.assign(ghost.style, {
    left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`,
  });
  document.body.appendChild(ghost);
  await nextTick();
  const sb = opts.sidebar?.getBoundingClientRect();
  // ponytail: an aside hidden by v-show measures 0×0, which flightTarget reads as "no sidebar".
  const to = flightTarget(opts.heading()?.getBoundingClientRect() ?? null, sb ?? null, window.innerWidth, window.innerHeight);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const s = Math.min(to.width / from.width, to.height / from.height);
  const anim = ghost.animate(
    [
      { transform: "translate(0, 0) scale(1)", opacity: 0.9 },
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.15 },
    ],
    { duration: DURATION_MS, easing: "cubic-bezier(0.4, 0, 0.7, 1)", fill: "forwards" },
  );
  anim.onfinish = anim.oncancel = () => ghost.remove();
}
