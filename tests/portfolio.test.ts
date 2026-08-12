import test from "node:test";
import assert from "node:assert/strict";
import { calculateRebalancedPortfolioIndex, calculateRebalancedPortfolioIndexSeries } from "../src/lib/portfolio.ts";

test("portfolio index compounds each league type through episode rebalancing", () => {
  const index = calculateRebalancedPortfolioIndex([
    { leagueType: "S", startsAt: "2026-07-01T00:00:00.000Z", factor: 1.1 },
    { leagueType: "S", startsAt: "2026-08-01T00:00:00.000Z", factor: 0.9 },
    { leagueType: "M", startsAt: "2026-07-01T00:00:00.000Z", factor: 1.2 },
  ]);

  assert.equal(index, 1095);
});

test("portfolio index sorts segments by date before compounding", () => {
  const index = calculateRebalancedPortfolioIndex([
    { leagueType: "S", startsAt: "2026-08-01T00:00:00.000Z", factor: 0.9 },
    { leagueType: "S", startsAt: "2026-07-01T00:00:00.000Z", factor: 1.1 },
  ]);

  assert.equal(index, 990);
});

test("portfolio index keeps compounding through season boundaries", () => {
  const index = calculateRebalancedPortfolioIndex([
    { leagueType: "S", startsAt: "2026-12-01T00:00:00.000Z", factor: 1.05 },
    { leagueType: "S", startsAt: "2027-01-01T00:00:00.000Z", factor: 1.1 },
    { leagueType: "L", startsAt: "2026-07-01T00:00:00.000Z", factor: 1.2 },
    { leagueType: "L", startsAt: "2027-01-01T00:00:00.000Z", factor: 0.95 },
  ]);

  assert.equal(index, 1147.5);
});

test("portfolio index series preserves episode rebalancing on every trading day", () => {
  const series = calculateRebalancedPortfolioIndexSeries([
    {
      leagueType: "S",
      startsAt: "2026-07-01T00:00:00.000Z",
      entries: [
        {
          startPrice: 100,
          snapshots: [
            { date: "2026-07-01T13:30:00.000Z", price: 100 },
            { date: "2026-07-31T13:30:00.000Z", price: 110 },
          ],
        },
      ],
    },
    {
      leagueType: "S",
      startsAt: "2026-08-01T00:00:00.000Z",
      entries: [
        {
          startPrice: 200,
          snapshots: [
            { date: "2026-08-01T13:30:00.000Z", price: 200 },
            { date: "2026-08-31T13:30:00.000Z", price: 180 },
          ],
        },
      ],
    },
    {
      leagueType: "M",
      startsAt: "2026-07-01T00:00:00.000Z",
      entries: [
        {
          startPrice: 50,
          snapshots: [
            { date: "2026-07-01T13:30:00.000Z", price: 50 },
            { date: "2026-08-31T13:30:00.000Z", price: 60 },
          ],
        },
      ],
    },
  ]);

  assert.deepEqual(series, [
    { date: "2026-07-01", value: 1000 },
    { date: "2026-07-31", value: 1050 },
    { date: "2026-08-01", value: 1050 },
    { date: "2026-08-31", value: 1095 },
  ]);
});
