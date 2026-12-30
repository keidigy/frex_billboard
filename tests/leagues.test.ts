import test from "node:test";
import assert from "node:assert/strict";
import { entryBasisPrice, type EntryBasisState } from "../src/lib/entry-basis.ts";
import { isRegistrationOpenAt } from "../src/lib/league-registration.ts";
import { scheduledLeagues } from "../src/lib/league-schedule.ts";

test("season 4 opens three registrations at 05:00 KST five days before January", () => {
  const opens = "2026-12-26T20:00:00.000Z";
  const starts = "2026-12-31T20:00:00.000Z";
  assert.equal(scheduledLeagues(new Date(Date.parse(opens) - 1)).length, 9);
  const leagues = scheduledLeagues(new Date(opens));
  assert.equal(leagues.length, 18);
  const openIds = (at: string) => leagues.filter(l => isRegistrationOpenAt(l, at)).map(l => l.id);
  assert.deepEqual(openIds(opens), ["S4LSE1", "S4LME1", "S4LLE1"]);
  assert.deepEqual(openIds(starts), []);
  assert.deepEqual(openIds("2027-01-26T20:00:00.000Z"), ["S4LSE2"]);
});

test("later seasons have unique IDs and continuous schedules across leap years", () => {
  const leagues = scheduledLeagues(new Date("2028-06-26T05:00:00+09:00"));
  assert.equal(leagues.length, 45);
  assert.equal(new Set(leagues.map(l => l.id)).size, 45);
  for (const type of ["S", "M", "L"]) {
    const rows = leagues.filter(l => l.league_type === type);
    rows.forEach((row, i) => {
      if (i) assert.equal(rows[i - 1].ends_at, row.starts_at);
      assert.equal(Date.parse(row.starts_at) - Date.parse(row.registration_opens_at), 5 * 86400000);
    });
  }
});

function entry(overrides: Partial<EntryBasisState>): EntryBasisState {
  return {
    start_price: 100,
    end_price: null,
    early_confirm_price: null,
    ranking_price: null,
    current_price: 100,
    ended_at: null,
    early_confirmed: 0,
    ...overrides,
  };
}

test("entryBasisPrice uses current price for active entries even if stale ranking price exists", () => {
  const basis = entryBasisPrice(
    entry({
      ranking_price: 90,
      current_price: 120,
    })
  );

  assert.equal(basis, 120);
});

test("entryBasisPrice keeps early-confirmed and ended entries fixed", () => {
  assert.equal(
    entryBasisPrice(entry({ early_confirmed: 1, early_confirm_price: 110, ranking_price: 110, current_price: 140 })),
    110
  );
  assert.equal(
    entryBasisPrice(entry({ end_price: 105, ranking_price: 105, current_price: 80, ended_at: "2026-08-01T00:00:00.000Z" })),
    105
  );
});

test("registration window stays open for the next short league while the current one is active", () => {
  const now = "2026-07-29T10:00:00.000Z";
  const activeJulyShortLeague = {
    registration_opens_at: "2026-06-23T20:00:00.000Z",
    starts_at: "2026-06-30T20:00:00.000Z",
  };
  const upcomingAugustShortLeague = {
    registration_opens_at: "2026-07-24T20:00:00.000Z",
    starts_at: "2026-07-31T20:00:00.000Z",
  };

  assert.equal(isRegistrationOpenAt(activeJulyShortLeague, now), false);
  assert.equal(isRegistrationOpenAt(upcomingAugustShortLeague, now), true);
});
