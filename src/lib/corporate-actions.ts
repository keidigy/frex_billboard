export type StockSplitAction = {
  id: string;
  symbol: string;
  market: string;
  effectiveAt: string;
  priceMultiplier: number;
  sourceUrl: string;
};

export const knownStockSplits: StockSplitAction[] = [
  {
    id: "mnst-2026-08-11-2-for-1",
    symbol: "MNST",
    market: "US",
    effectiveAt: "2026-08-11T00:00:00.000Z",
    priceMultiplier: 0.5,
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/865752/000110465926081842/tm2619964d1_8k.htm",
  },
];

export function shouldAdjustForStockSplit(action: StockSplitAction, leagueStartsAt: string, priceAt: string) {
  return leagueStartsAt < action.effectiveAt && priceAt < action.effectiveAt;
}
