import { cache } from "react";
import { kstDateKey } from "@/lib/daily-price-policy";
import { dbAll, dbBatch, dbGet, dbRun, nowIso } from "@/lib/db";
import { entryBasisPrice } from "@/lib/entry-basis";
import { buildFinalizationPatch, pickFinalClose } from "@/lib/finalization";
import { isRegistrationOpenAt } from "@/lib/league-registration";
import { historicalCloses } from "@/lib/markets";
import { calculateRebalancedPortfolioIndex, calculateRebalancedPortfolioIndexSeries } from "@/lib/portfolio";
import type { League, LeagueEntry, LeagueEntryWithUser, LeagueType, RankedEntry } from "@/lib/types";

import { scheduledLeagues } from "@/lib/league-schedule";

export const ensureDefaultLeagues = cache(async () => {
  const now = await getDebugNow();
  const existing = await dbAll<{ id: string }>("SELECT id FROM leagues");
  const ids = new Set(existing.map((row) => row.id));
  const createdAt = nowIso();
  const missing = scheduledLeagues(now).filter((league) => !ids.has(league.id));
  if (!missing.length) return;

  // Concurrent page requests and the daily cron can discover the same missing season.
  await dbBatch(
    missing.map((league) => ({
      sql: `INSERT INTO leagues
        (id, season_number, league_type, episode, name, starts_at, ends_at, registration_opens_at, early_confirm_opens_at, created_at)
        VALUES (@id, @season_number, @league_type, @episode, @name, @starts_at, @ends_at, @registration_opens_at, @early_confirm_opens_at, @created_at)
        ON CONFLICT DO NOTHING`,
      args: { ...league, created_at: createdAt },
    }))
  );
});

export const getDebugNow = cache(async () => {
  const row = await dbGet<{ value: string }>("SELECT value FROM debug_state WHERE key = 'now'");
  return row?.value ? new Date(row.value) : new Date();
});

export async function getVisibleLeagues() {
  await ensureDefaultLeagues();
  const now = (await getDebugNow()).toISOString();
  const rows = await dbAll<League>(
    `SELECT * FROM leagues
     WHERE registration_opens_at <= ? AND ends_at > ?
     ORDER BY starts_at ASC,
       CASE league_type WHEN 'S' THEN 1 WHEN 'M' THEN 2 ELSE 3 END ASC`,
    [now, now]
  );

  const byType = new Map<LeagueType, League>();
  for (const row of rows) {
    if (!byType.has(row.league_type)) byType.set(row.league_type, row);
  }
  return (["S", "M", "L"] as LeagueType[]).map((type) => byType.get(type)).filter(Boolean) as League[];
}

export async function getRegistrableLeagues() {
  await ensureDefaultLeagues();
  const now = (await getDebugNow()).toISOString();
  const rows = await dbAll<League>(
    `SELECT * FROM leagues
     WHERE registration_opens_at <= ? AND starts_at > ?
     ORDER BY starts_at ASC,
       CASE league_type WHEN 'S' THEN 1 WHEN 'M' THEN 2 ELSE 3 END ASC`,
    [now, now]
  );

  return rows.filter((league) => isRegistrationOpenAt(league, now));
}

export async function getAllLeagues() {
  await ensureDefaultLeagues();
  return dbAll<League>(
    `SELECT * FROM leagues
     ORDER BY starts_at DESC,
       CASE league_type WHEN 'L' THEN 1 WHEN 'M' THEN 2 ELSE 3 END ASC`
  );
}

export async function getStartedLeagues() {
  await ensureDefaultLeagues();
  const now = (await getDebugNow()).toISOString();
  return dbAll<League>(
    `SELECT * FROM leagues
     WHERE starts_at <= ?
     ORDER BY starts_at DESC,
       CASE league_type WHEN 'L' THEN 1 WHEN 'M' THEN 2 ELSE 3 END ASC`,
    [now]
  );
}

export async function getLeague(id: string) {
  await ensureDefaultLeagues();
  return dbGet<League>("SELECT * FROM leagues WHERE id = ?", [id]);
}

function finalPriceWindow(endsAt: string) {
  const to = new Date(endsAt);
  const from = new Date(endsAt);
  from.setUTCDate(from.getUTCDate() - 14);
  return { from, to };
}

async function getStoredFinalPrice(entryId: string, endsAt: string) {
  return dbGet<{ at: string; price: number }>(
    `SELECT captured_at AS at, price
     FROM price_snapshots
     WHERE league_entry_id = ? AND captured_at <= ?
     ORDER BY captured_at DESC
     LIMIT 1`,
    [entryId, endsAt]
  );
}

export async function finalizeEndedLeagues(at?: Date) {
  await ensureDefaultLeagues();
  const now = (at ?? await getDebugNow()).toISOString();
  const rows = await dbAll<LeagueEntry & { league_ends_at: string }>(
    `SELECT league_entries.*, leagues.ends_at AS league_ends_at
     FROM league_entries
     JOIN leagues ON leagues.id = league_entries.league_id
     WHERE leagues.ends_at <= ?
       AND league_entries.disqualified = 0
       AND league_entries.start_price_finalized_at IS NOT NULL
       AND (league_entries.ended_at IS NULL OR league_entries.ranking_price IS NULL)
     ORDER BY leagues.ends_at ASC, league_entries.updated_at ASC`,
    [now]
  );

  for (const row of rows) {
    let finalPrice = null;
    const fixedPrice = row.early_confirmed ? row.ranking_price ?? row.early_confirm_price : row.end_price;

    if (fixedPrice == null) {
      if (row.provider === "debug-seed") {
        const point = await getStoredFinalPrice(row.id, row.league_ends_at);
        if (point) finalPrice = { price: point.price, provider: "debug-seed", at: point.at };
      } else {
        try {
          const { from, to } = finalPriceWindow(row.league_ends_at);
          const history = await historicalCloses(row.symbol, from, to);
          const point = pickFinalClose(history.points, row.league_ends_at);
          if (!point) throw new Error("No close before league end");
          finalPrice = { price: point.close, provider: history.provider, at: point.date };
        } catch {
          await dbRun("UPDATE league_entries SET manual_price_required = 1, updated_at = ? WHERE id = ?", [nowIso(), row.id]);
          continue;
        }
      }

      if (!finalPrice) {
        await dbRun("UPDATE league_entries SET manual_price_required = 1, updated_at = ? WHERE id = ?", [nowIso(), row.id]);
        continue;
      }
    }

    const patch = buildFinalizationPatch(row, row.league_ends_at, finalPrice);
    if (!patch) continue;

    const statements = [{
      sql: `UPDATE league_entries
       SET end_price = COALESCE(end_price, ?),
           ranking_price = ?,
           current_price = ?,
           provider = ?,
           last_price_at = ?,
           ended_at = ?,
           manual_price_required = ?,
           updated_at = ?
       WHERE id = ? AND (ended_at IS NULL OR ranking_price IS NULL) AND updated_at = ?`,
      args: [
        patch.endPrice,
        patch.rankingPrice,
        patch.currentPrice,
        patch.provider,
        patch.lastPriceAt,
        patch.endedAt,
        patch.manualPriceRequired,
        nowIso(),
        row.id,
        row.updated_at,
      ],
    }];

    if (patch.snapshot) {
      statements.push({
        sql: `INSERT INTO price_snapshots(id, league_entry_id, captured_at, price, provider)
              SELECT ?, ?, ?, ?, ? WHERE changes() = 1 AND NOT EXISTS (
                SELECT 1 FROM price_snapshots WHERE league_entry_id = ? AND captured_at = ? AND price = ?
              )`,
        args: [crypto.randomUUID(), row.id, patch.snapshot.at, patch.snapshot.price, patch.snapshot.provider,
          row.id, patch.snapshot.at, patch.snapshot.price],
      });
    }
    await dbBatch(statements);
  }
}

export async function canRegister(league: League) {
  const now = (await getDebugNow()).toISOString();
  return isRegistrationOpenAt(league, now);
}

export async function canEarlyConfirm(league: League) {
  const now = (await getDebugNow()).toISOString();
  return league.early_confirm_opens_at <= now && now < league.ends_at;
}

export async function getEntriesByLeague(leagues: League[]) {
  const groups = new Map<string, LeagueEntryWithUser[]>(leagues.map(l => [l.id, []]));
  if (!leagues.length) return groups;
  const entries = await dbAll<LeagueEntryWithUser>(
    `SELECT league_entries.*, users.real_name, users.approval_status
     FROM league_entries
     JOIN users ON users.id = league_entries.user_id
     WHERE league_entries.league_id IN (${leagues.map(() => "?").join(",")})
     ORDER BY users.real_name ASC`,
    leagues.map(l => l.id)
  );
  for (const entry of entries) groups.get(entry.league_id)!.push(entry);
  return groups;
}

export async function getApprovedActiveMembers() {
  return dbAll<Array<{ id: string; real_name: string }>[number]>(
    `SELECT id, real_name
     FROM users
     WHERE role = 'member'
       AND approval_status = 'approved'
       AND active_status = 'active'
     ORDER BY real_name ASC`
  );
}

export function rankEntries(entries: LeagueEntryWithUser[]) {
  const ranked = entries
    .filter((entry) => entry.disqualified === 0 && entry.start_price_finalized_at != null)
    .map((entry) => {
      const basisPrice = entryBasisPrice(entry);
      const returnPct = ((basisPrice - entry.start_price) / entry.start_price) * 100;
      return { ...entry, basisPrice, returnPct, rank: 0 };
    })
    .sort((a, b) => b.returnPct - a.returnPct);

  let lastReturn: number | null = null;
  let lastRank = 0;
  return ranked.map((entry, index) => {
    const rank = lastReturn === entry.returnPct ? lastRank : index + 1;
    lastReturn = entry.returnPct;
    lastRank = rank;
    return { ...entry, rank };
  }) as RankedEntry[];
}

export async function getLeagueViews(leagues: League[]) {
  const [members, groups, date] = await Promise.all([getApprovedActiveMembers(), getEntriesByLeague(leagues), getDebugNow()]);
  return leagues.map(league => {
    const entries = groups.get(league.id)!;
    const ranked = rankEntries(entries);
    return { league, ranked, rows: dashboardRows(league, entries, ranked, members, date.toISOString()) };
  });
}

function dashboardRows(
  league: League, entries: LeagueEntryWithUser[], ranked: RankedEntry[],
  members: Awaited<ReturnType<typeof getApprovedActiveMembers>>, now: string
) {
  const rankedUserIds = new Set(ranked.map((entry) => entry.user_id));
  const entryByUserId = new Map(entries.map((entry) => [entry.user_id, entry]));

  const pendingRows = entries
    .filter((entry) => entry.disqualified === 0 && entry.start_price_finalized_at == null)
    .map((entry) => ({
      kind: "pending" as const,
      entry,
      status: entry.manual_price_required ? "시작가 보정 필요" : "시작가 확정 대기",
    }));

  // Imported standings only identify participants, not absent members.
  const inactiveRows = (league.season_number < 3 ? [] : members)
    .filter((member) => {
      const entry = entryByUserId.get(member.id);
      return !rankedUserIds.has(member.id) && (entry == null || entry.start_price_finalized_at != null);
    })
    .map((member) => {
      const entry = entryByUserId.get(member.id);
      const status = entry?.disqualified ? "실격" : league.starts_at <= now ? "실격" : "미등록";
      return {
        kind: "inactive" as const,
        user_id: member.id,
        real_name: member.real_name,
        status,
      };
    });

  return [
    ...ranked.map((entry) => ({ kind: "ranked" as const, entry })),
    ...pendingRows,
    ...inactiveRows,
  ];
}

export async function getPriceSeriesByEntry(ids: string[]) {
  const groups = new Map<string, { date: string; close: number }[]>();
  if (!ids.length) return groups;
  const points = await dbAll<{ league_entry_id: string; date: string; close: number }>(
    `SELECT league_entry_id, captured_at AS date, price AS close FROM price_snapshots
     WHERE league_entry_id IN (${ids.map(() => "?").join(",")}) ORDER BY league_entry_id, captured_at`, ids
  );
  for (const { league_entry_id, date, close } of points) {
    const series = groups.get(league_entry_id) ?? [];
    series.push({ date, close });
    groups.set(league_entry_id, series);
  }
  return groups;
}

export async function getPortfolioIndex(leagueIds: string[]) {
  if (leagueIds.length === 0) return 1000;
  const placeholders = leagueIds.map(() => "?").join(",");
  const rows = await dbAll<{ start_price: number; basis: number }>(
    `SELECT start_price,
       CASE
         WHEN ended_at IS NOT NULL OR end_price IS NOT NULL
           THEN COALESCE(ranking_price, end_price, current_price, start_price)
         WHEN early_confirmed = 1
           THEN COALESCE(ranking_price, early_confirm_price, current_price, start_price)
         ELSE COALESCE(current_price, start_price)
       END AS basis
     FROM league_entries
     WHERE league_id IN (SELECT id FROM leagues WHERE season_number >= 3 AND id IN (${placeholders}))
       AND disqualified = 0
       AND start_price_finalized_at IS NOT NULL`,
    leagueIds
  );
  if (rows.length === 0) return 1000;
  const avgReturn = rows.reduce((sum, row) => sum + row.basis / row.start_price, 0) / rows.length;
  return 1000 * avgReturn;
}

async function loadPortfolio(now: string) {
  const rows = await dbAll<{ league_type: string; starts_at: string; factor: number }>(
    `SELECT l.league_type, l.starts_at, COALESCE(AVG(
       CASE WHEN e.ended_at IS NOT NULL OR e.end_price IS NOT NULL
           THEN COALESCE(e.ranking_price, e.end_price, e.current_price, e.start_price)
         WHEN e.early_confirmed = 1
           THEN COALESCE(e.ranking_price, e.early_confirm_price, e.current_price, e.start_price)
         ELSE COALESCE(e.current_price, e.start_price)
       END / e.start_price), 1) AS factor
     FROM leagues l LEFT JOIN league_entries e ON e.league_id = l.id
       AND e.disqualified = 0 AND e.start_price_finalized_at IS NOT NULL
     WHERE l.season_number >= 3 AND l.starts_at <= ? GROUP BY l.id ORDER BY l.starts_at`, [now]
  );
  return calculateRebalancedPortfolioIndex(rows.map(row => ({
    leagueType: row.league_type, startsAt: row.starts_at, factor: row.factor,
  })));
}

// Only shared league values are cached. Check the DB revision on every request.
let portfolioCache: { key: string; value: Promise<number>; series?: Promise<{date: string; value: number}[]> } | undefined;

async function portfolioState() {
  await ensureDefaultLeagues();
  const now = (await getDebugNow()).toISOString();
  const revision = await dbGet<{revision: number; started: number}>(
    "SELECT revision, (SELECT COUNT(*) FROM leagues WHERE starts_at <= ?) AS started FROM portfolio_revision WHERE id = 1", [now]
  );
  const key = JSON.stringify([revision?.revision, revision?.started, kstDateKey(now)]);
  if (portfolioCache?.key !== key) {
    const value = loadPortfolio(now);
    portfolioCache = { key, value };
    value.catch(() => {
      if (portfolioCache?.value === value) portfolioCache = undefined;
    });
  }
  return portfolioCache;
}

export async function getRebalancedPortfolioIndex() {
  return (await portfolioState()).value;
}

export async function getRebalancedPortfolioIndexSeries() {
  const state = await portfolioState();
  state.series ??= state.value.then(loadPortfolioSeries).catch(error => {
    state.series = undefined;
    throw error;
  });
  return state.series;
}

async function loadPortfolioSeries(currentValue: number) {
  const leagues = (await getStartedLeagues()).filter(league => league.season_number >= 3);
  if (!leagues.length) return [{ date: (await getDebugNow()).toISOString(), value: currentValue }];

  const placeholders = leagues.map(() => "?").join(",");
  const entries = await dbAll<{ id: string; league_id: string; start_price: number }>(
    `SELECT id, league_id, start_price
     FROM league_entries
     WHERE league_id IN (${placeholders})
       AND disqualified = 0
       AND start_price_finalized_at IS NOT NULL`,
    leagues.map((league) => league.id)
  );
  const entryIds = entries.map((entry) => entry.id);
  const snapshots = entryIds.length
    ? await dbAll<{ league_entry_id: string; date: string; price: number }>(
        `SELECT league_entry_id, captured_at AS date, price
         FROM price_snapshots
         WHERE league_entry_id IN (${entryIds.map(() => "?").join(",")})
         ORDER BY captured_at ASC`,
        entryIds
      )
    : [];
  const snapshotsByEntry = new Map<string, { date: string; price: number }[]>();
  for (const snapshot of snapshots) {
    const points = snapshotsByEntry.get(snapshot.league_entry_id) ?? [];
    points.push({ date: snapshot.date, price: snapshot.price });
    snapshotsByEntry.set(snapshot.league_entry_id, points);
  }

  const points = calculateRebalancedPortfolioIndexSeries(
    leagues.map((league) => ({
      leagueType: league.league_type,
      startsAt: league.starts_at,
      entries: entries
        .filter((entry) => entry.league_id === league.id)
        .map((entry) => ({ startPrice: entry.start_price, snapshots: snapshotsByEntry.get(entry.id) ?? [] })),
    })),
    1000
  );
  const now = await getDebugNow();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const value = currentValue;
  const last = points.at(-1);
  if (last?.date === today) last.value = value;
  else points.push({ date: today, value });

  return points;
}
