export type PortfolioReturnSegment = {
  leagueType: string;
  startsAt: string;
  factor: number;
};

export type PortfolioIndexLeague = {
  leagueType: string;
  startsAt: string;
  entries: {
    startPrice: number;
    snapshots: { date: string; price: number }[];
  }[];
};

export type PortfolioIndexPoint = {
  date: string;
  value: number;
};

const kst = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

function dateKey(iso: string) {
  return kst.format(new Date(iso));
}

export function calculateRebalancedPortfolioIndex(segments: PortfolioReturnSegment[], baseValue = 1000) {
  const byType = new Map<string, PortfolioReturnSegment[]>();

  for (const segment of segments) {
    const factor = Number.isFinite(segment.factor) && segment.factor > 0 ? segment.factor : 1;
    const current = byType.get(segment.leagueType) ?? [];
    current.push({ ...segment, factor });
    byType.set(segment.leagueType, current);
  }

  const typeValues = [...byType.values()].map((items) => {
    return items
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .reduce((value, item) => value * item.factor, baseValue);
  });

  if (typeValues.length === 0) return baseValue;
  return typeValues.reduce((sum, value) => sum + value, 0) / typeValues.length;
}

export function calculateRebalancedPortfolioIndexSeries(leagues: PortfolioIndexLeague[], baseValue = 1000) {
  const normalizedLeagues = leagues.map((league) => ({
    ...league,
    startDate: dateKey(league.startsAt),
    entries: league.entries.map((entry) => ({
      ...entry,
      snapshots: entry.snapshots
        .map((snapshot) => ({ ...snapshot, date: dateKey(snapshot.date) }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    })),
  }));
  const dates = Array.from(
    new Set(normalizedLeagues.flatMap((league) => [league.startDate, ...league.entries.flatMap((entry) => entry.snapshots.map((point) => point.date))]))
  ).sort();

  return dates.map((date): PortfolioIndexPoint => {
    const segments = normalizedLeagues
      .filter((league) => league.startDate <= date)
      .map((league) => {
        const factors = league.entries.map((entry) => {
          const latest = entry.snapshots.findLast((snapshot) => snapshot.date <= date);
          const price = latest?.price ?? entry.startPrice;
          return entry.startPrice > 0 && Number.isFinite(price) ? price / entry.startPrice : 1;
        });
        const factor = factors.length > 0 ? factors.reduce((sum, value) => sum + value, 0) / factors.length : 1;
        return { leagueType: league.leagueType, startsAt: league.startsAt, factor };
      });

    return { date, value: calculateRebalancedPortfolioIndex(segments, baseValue) };
  });
}
