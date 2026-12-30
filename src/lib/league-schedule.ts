import type { League } from "./types";

const day = 86_400_000;
const formats = [
  { type: "S", months: 1, earlyDays: 7 },
  { type: "M", months: 3, earlyDays: 14 },
  { type: "L", months: 6, earlyDays: 28 },
] as const;

// Season 3 began July 2026. Each boundary is 05:00 KST on the first.
function boundary(monthOffset: number) {
  return Date.UTC(2026, 6 + monthOffset, 1, 5 - 9);
}

export function scheduledLeagues(now: Date) {
  const rows: Omit<League, "created_at">[] = [];
  for (let offset = 0; offset === 0 || boundary(offset) - 5 * day <= now.getTime(); offset += 6) {
    const season = 3 + offset / 6;
    for (const { type, months, earlyDays } of formats) {
      for (let month = 0; month < 6; month += months) {
        const episode = month / months + 1;
        const id = `S${season}L${type}E${episode}`;
        const start = boundary(offset + month);
        const end = boundary(offset + month + months);
        rows.push({
          id, name: id, season_number: season, league_type: type, episode,
          starts_at: new Date(start).toISOString(),
          ends_at: new Date(end).toISOString(),
          registration_opens_at: new Date(start - 5 * day).toISOString(),
          early_confirm_opens_at: new Date(end - earlyDays * day).toISOString(),
        });
      }
    }
  }
  return rows;
}
