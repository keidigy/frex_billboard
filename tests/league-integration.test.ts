import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

// Node's native TS runner does not resolve Next's @ alias.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      return { url: pathToFileURL("src/" + specifier.slice(2) + ".ts").href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
process.env.TURSO_DATABASE_URL = "file::memory:";
delete process.env.TURSO_AUTH_TOKEN;
const { dbRun, dbGet } = await import("../src/lib/db.ts");
const leagues = await import("../src/lib/leagues.ts");
const { providers } = await import("../src/lib/market/providers.ts");
const { searchSymbols } = await import("../src/lib/markets.ts");
const { captureDailyPriceSnapshots } = await import("../src/lib/daily-prices.ts");

test("direct edits invalidate cached NPI and history, failed closes retry once and freeze", async () => {
  const at = "2026-07-15T00:00:00.000Z";
  await dbRun("INSERT INTO debug_state VALUES ('now', ?, ?)", [at, at]);
  await leagues.ensureDefaultLeagues();
  await dbRun(`INSERT INTO users(id,password_hash,real_name,role,approval_status,active_status,created_at,updated_at)
    VALUES ('tester','unused','tester','member','approved','active',?,?)`, [at, at]);
  await dbRun(`INSERT INTO league_entries(id,league_id,user_id,stock_name,symbol,market,start_price,currency,
    current_price,start_price_finalized_at,created_at,updated_at)
    VALUES ('e','S3LSE1','tester','Test','TEST','US',100,'USD',100,?,?,?)`, [at, at, at]);
  await dbRun("INSERT INTO price_snapshots VALUES ('s','e','2026-07-02T00:00:00.000Z',100,'test')");
  assert.equal(await leagues.getRebalancedPortfolioIndex(), 1000);
  const first = await leagues.getRebalancedPortfolioIndexSeries();
  assert.equal(await leagues.getRebalancedPortfolioIndexSeries(), first);
  await dbRun("UPDATE price_snapshots SET price=115 WHERE id='s'");
  assert.equal((await leagues.getRebalancedPortfolioIndexSeries()).at(-2)?.value, 1050);
  await dbRun("UPDATE league_entries SET current_price=130 WHERE id='e'");
  assert.equal(await leagues.getRebalancedPortfolioIndex(), 1100);
  const end = new Date("2026-07-31T20:00:00.000Z");
  let calls = 0;
  for (const provider of providers) {
    provider.getHistoricalCloses = async () => {
      calls++;
      throw Error("offline");
    };
  }
  await captureDailyPriceSnapshots(end);
  const read = () => dbGet<{manual_price_required: number; ranking_price: number | null}>(
    "SELECT manual_price_required,ranking_price FROM league_entries WHERE id='e'"
  );
  assert.equal((await read())?.manual_price_required, 1);
  const previous = calls;
  await leagues.getLeagueViews(await leagues.getStartedLeagues());
  assert.equal(calls, previous);
  providers[0].getHistoricalCloses = async () => [{ date: end.toISOString(), close: 140 }];
  await captureDailyPriceSnapshots(end);
  await captureDailyPriceSnapshots(end);
  assert.equal((await read())?.ranking_price, 140);
  assert.equal((await read())?.manual_price_required, 0);
  assert.equal((await dbGet<{n:number}>("SELECT COUNT(*) n FROM price_snapshots WHERE price=140"))?.n, 1);
});

test("search runs concurrently, tolerates failure and preserves provider priority", async () => {
  let active = 0;
  let peak = 0;
  providers.forEach((provider, i) => {
    provider.searchSymbols = async () => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 10 - i));
      active--;
      if (i === 1) throw Error("offline");
      return [{ symbol: "ABC", displaySymbol: "ABC", name: "ABC", market: "US", currency: "USD",
        type: "stock", source: provider.name, exchange: "US", marketCap: null }];
    };
  });
  const results = await searchSymbols("ABC");
  assert.equal(peak, providers.length);
  assert.equal(results.length, 1);
  assert.equal(results[0].source, providers[0].name);
});

test("prizes follow closed league results, fines, paid fees and corrections", async () => {
  const { getPrizeRankings } = await import("../src/lib/rankings.ts");
  const end = "2026-12-31T20:00:00.000Z";
  await dbRun("UPDATE debug_state SET value=? WHERE key='now'", ["2026-12-31T19:59:59.999Z"]);
  await leagues.ensureDefaultLeagues();
  for (let i = 1; i <= 9; i++) {
    const id = "player" + i;
    await dbRun(`INSERT INTO users(id,password_hash,real_name,role,approval_status,active_status,created_at,updated_at)
      VALUES (?,'unused',?,'member','approved','active',?,?)`, [id, id, end, end]);
    for (const league of ["S3LSE6", "S3LME2", "S3LLE1"]) {
      await dbRun(`INSERT INTO league_entries(id,league_id,user_id,stock_name,symbol,market,start_price,currency,
        current_price,ranking_price,ended_at,start_price_finalized_at,created_at,updated_at)
        VALUES (?,?,?,'Test',?,'US',100,'USD',?,?,?,?,?,?)`,
        [league + id, league, id, id, i, 110 - i, end, end, end, end]);
    }
  }
  const players = async () => (await getPrizeRankings()).filter(row => row.userId.startsWith("player"));
  assert.deepEqual(await players(), []);
  await dbRun("UPDATE debug_state SET value=? WHERE key='now'", [end]);
  const rows = await players();
  assert.deepEqual(rows.map(row => row.prize), [243000, 145800, 97200, 0, 0, 0, 0, -18000, -18000]);
  assert.equal(rows.reduce((sum, row) => sum + row.net, 0), 0);
  assert.equal(rows[7].rank, rows[8].rank);
  await dbRun("UPDATE league_entries SET ranking_price=109 WHERE id='S3LSE6player2'");
  assert.equal((await players())[0].prize, 237900);
  await dbRun("UPDATE league_entries SET disqualified=1 WHERE id='S3LSE6player9'");
  const updated = await players();
  assert.equal(updated[0].prize, 217500 + 17200);
  assert.equal(updated.find(row => row.userId === "player9")?.net, -60000);
});

test("archived leagues charge by calendar month without changing NPI", async () => {
  const { getPrizeRankings } = await import("../src/lib/rankings.ts");
  const before = await leagues.getRebalancedPortfolioIndex();
  const series = await leagues.getRebalancedPortfolioIndexSeries();
  const start = "2026-01-31T20:00:00.000Z";
  for (const [type, month] of [["M", "03"], ["L", "06"]]) {
    const end = `2026-${month}-${type === "M" ? "31" : "30"}T20:00:00.000Z`;
    const id = "S2L" + type + "E1";
    await dbRun("INSERT INTO leagues VALUES (?,2,?,1,?,?,?,?,?,?)", [id, type, id, start, end, start, start, end]);
    for (let i = 1; i <= 9; i++) {
      const player = "archive" + i;
      await dbRun(`INSERT OR IGNORE INTO users(id,password_hash,real_name,role,approval_status,active_status,created_at,updated_at)
        VALUES (?,'unused',?,'member','approved','active',?,?)`, [player, player, start, start]);
      await dbRun(`INSERT INTO league_entries(id,league_id,user_id,stock_name,symbol,market,start_price,currency,
        end_price,ranking_price,ended_at,start_price_finalized_at,created_at,updated_at)
        VALUES (?,?,?,'Test',?,'US',100,'USD',?,?,?,?,?,?)`,
        [id + player, id, player, player, 200 - i, 200 - i, end, start, start, end]);
    }
  }
  const rows = (await getPrizeRankings()).filter(row => row.userId.startsWith("archive"));
  assert.equal(rows[0].prize, 50000 + 122500);
  assert.equal(rows[8].net, -35000 - 15000);
  assert.equal(await leagues.getRebalancedPortfolioIndex(), before);
  assert.deepEqual(await leagues.getRebalancedPortfolioIndexSeries(), series);
});
