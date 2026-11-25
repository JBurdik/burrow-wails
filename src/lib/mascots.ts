// Working-line mascots: 8-frame 40x20 pixel strips (320x20 PNG). The
// dachshund is the original; every `assets/mascots/<id>-run.png` is picked up
// automatically, so a new mascot is just a new file.
import dachshund from "@/assets/dachshund-run.png";

export interface Mascot {
  id: string;
  name: string;
  src: string;
  reverse: boolean; // the dachshund's leg cycle was drawn backwards
}

const files = import.meta.glob("../assets/mascots/*-run.png", {
  eager: true,
  import: "default",
}) as Record<string, string>;

// Display names; a file without one shows its id, title-cased.
const NAMES: Record<string, string> = {
  fox: "Ember",
  hedgehog: "Bramble",
  mole: "Pebble",
  slime: "Puddle",
  robot: "Rivet",
  axolotl: "Gillbert",
};

const displayName = (id: string) => NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

export const MASCOTS: Mascot[] = [
  { id: "dachshund", name: "Dachshund", src: dachshund, reverse: true },
  ...Object.entries(files)
    .map(([path, src]) => {
      const id = path.split("/").pop()!.replace(/-run\.png$/, "");
      return { id, name: displayName(id), src, reverse: false };
    })
    .sort((a, b) => a.name.localeCompare(b.name)),
];

export function mascotById(id: string): Mascot {
  return MASCOTS.find((m) => m.id === id) ?? MASCOTS[0];
}
