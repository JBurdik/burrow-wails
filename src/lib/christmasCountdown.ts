// Text for the Christmas theme's snowdrift (AnimatedBackdrop "snow"): calendar
// days until Christmas Eve (Dec 24), a greeting Dec 24–26, then next year's count.
export function christmasCountdown(now: Date): string {
  const y = now.getFullYear();
  const d = now.getDate();
  if (now.getMonth() === 11 && d >= 24 && d <= 26) return "Merry Christmas! 🎄";
  const today = new Date(y, now.getMonth(), d);
  let eve = new Date(y, 11, 24);
  if (today > eve) eve = new Date(y + 1, 11, 24);
  // round, not floor: a DST switch makes one "day" 23 or 25 h long
  const days = Math.round((eve.getTime() - today.getTime()) / 86_400_000);
  return days === 1 ? "Christmas Eve is tomorrow! 🎄" : `${days} days to Christmas 🎄`;
}
