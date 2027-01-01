import { getAllLeagues, getDebugNow, getEntriesByLeague, rankEntries } from "@/lib/leagues";
import { kstDateKey } from "@/lib/daily-price-policy";

export type HistoricalRankingMode = "medal" | "score" | "prize";

const penalties = { S: 3000, M: 5000, L: 10000 };

function monthIndex(iso: string) {
  const [year, month] = kstDateKey(iso)!.split("-").map(Number);
  return year * 12 + month;
}
const shares = [50, 30, 20];

export async function getPrizeRankings() {
  const now = (await getDebugNow()).toISOString();
  const leagues = (await getAllLeagues()).filter(league => league.ends_at <= now);
  const groups = await getEntriesByLeague(leagues);
  const totals = new Map<string, { userId: string; realName: string; prize: number; net: number }>();

  for (const league of leagues) {
    const ranked = rankEntries(groups.get(league.id)!);
    // League end is the exclusive 05:00 KST boundary of the next month.
    const fee = 5000 * (monthIndex(league.ends_at) - monthIndex(league.starts_at));
    const penalty = penalties[league.league_type];
    const fine = (rank: number) => rank === 8 || rank === 9 ? penalty : 0;
    const pool = ranked.reduce((sum, entry) => sum + fee + fine(entry.rank), 0);

    for (let i = 0; i < ranked.length;) {
      const rank = ranked[i].rank;
      let end = i + 1;
      while (end < ranked.length && ranked[end].rank === rank) end++;
      // Tied players share the awards for the places they occupy.
      const percent = shares.slice(i, end).reduce((sum, share) => sum + share, 0);
      const award = Math.floor(pool * percent / 100 / (end - i));
      for (; i < end; i++) {
        const { user_id: userId, real_name: realName } = ranked[i];
        const row = totals.get(userId) ?? { userId, realName, prize: 0, net: 0 };
        row.prize += award - fine(rank);
        row.net += award - fine(rank) - fee;
        totals.set(userId, row);
      }
    }
  }

  const rows = [...totals.values()].sort((a, b) => b.prize - a.prize || a.realName.localeCompare(b.realName, "ko"));
  let rank = 0;
  return rows.map((row, index) => {
    if (row.prize !== rows[index - 1]?.prize) rank = index + 1;
    return { ...row, rank };
  });
}

export type HistoricalRankingRow = {
  userId: string;
  realName: string;
  rank: number;
  score: number;
  placements: number[];
  firsts: number;
  seconds: number;
  thirds: number;
};

function baseScore(rank: number) {
  return Math.max(10 - rank, 1);
}

function leagueWeight(type: string) {
  if (type === "L") return 6;
  if (type === "M") return 3;
  return 1;
}

export async function getHistoricalRankings(mode: Exclude<HistoricalRankingMode, "prize">) {
  const leagues = await getAllLeagues();
  const groups = await getEntriesByLeague(leagues);
  const byUser = new Map<string, HistoricalRankingRow>();

  for (const league of leagues) {
    const ranked = rankEntries(groups.get(league.id)!);
    for (const entry of ranked) {
      const existing =
        byUser.get(entry.user_id) ??
        ({
          userId: entry.user_id,
          realName: entry.real_name,
          rank: 0,
          score: 0,
          placements: [],
          firsts: 0,
          seconds: 0,
          thirds: 0,
        } satisfies HistoricalRankingRow);

      existing.placements[entry.rank] = (existing.placements[entry.rank] ?? 0) + 1;
      existing.score += baseScore(entry.rank) * leagueWeight(league.league_type);
      existing.firsts = existing.placements[1] ?? 0;
      existing.seconds = existing.placements[2] ?? 0;
      existing.thirds = existing.placements[3] ?? 0;
      byUser.set(entry.user_id, existing);
    }
  }

  const rows = [...byUser.values()];
  rows.sort((a, b) => {
    if (mode === "score") return b.score - a.score || a.realName.localeCompare(b.realName);
    const maxPlacement = Math.max(a.placements.length, b.placements.length, 10);
    for (let rank = 1; rank < maxPlacement; rank += 1) {
      const diff = (b.placements[rank] ?? 0) - (a.placements[rank] ?? 0);
      if (diff !== 0) return diff;
    }
    return a.realName.localeCompare(b.realName);
  });

  let previousKey = "";
  let previousRank = 0;
  return rows.map((row, index) => {
    const key =
      mode === "score"
        ? String(row.score)
        : Array.from({ length: 20 }, (_, i) => row.placements[i + 1] ?? 0).join(",");
    const rank = key === previousKey ? previousRank : index + 1;
    previousKey = key;
    previousRank = rank;
    return { ...row, rank };
  });
}
