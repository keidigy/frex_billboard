import { dbAll, dbRun, nowIso } from "@/lib/db";
import { providers } from "@/lib/market/providers";
import type { Currency, PricePoint, SymbolSearchResult } from "@/lib/types";

async function availableProviders() {
  const disabled = await dbAll<{key: string}>("SELECT key FROM debug_state WHERE key LIKE 'fail.%' AND value = '1'");
  return providers.filter(provider => !disabled.some(row => row.key === "fail." + provider.name));
}

function dedupe(results: SymbolSearchResult[]) {
  const map = new Map<string, SymbolSearchResult>();
  for (const result of results) {
    const key = `${result.market}:${result.displaySymbol}`;
    if (!map.has(key)) map.set(key, result);
  }
  return [...map.values()];
}

export async function searchSymbols(query: string) {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const active = await availableProviders();
  const results = await Promise.allSettled(active.map(provider => provider.searchSymbols(trimmed)));
  return dedupe(results.flatMap(result => result.status === "fulfilled" ? result.value : [])).slice(0, 12);
}

export async function latestClose(symbol: string) {
  const errors: string[] = [];
  for (const provider of await availableProviders()) {
    try {
      const latest = await provider.getLatestClose(symbol);
      return { ...latest, provider: provider.name };
    } catch (error) {
      errors.push(`${provider.name}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  throw new Error(errors.join(" | "));
}

export async function historicalCloses(symbol: string, from: Date, to: Date) {
  const errors: string[] = [];
  for (const provider of await availableProviders()) {
    try {
      const points = await provider.getHistoricalCloses(symbol, from, to);
      if (points.length > 0) return { points, provider: provider.name };
    } catch (error) {
      errors.push(`${provider.name}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  throw new Error(errors.join(" | "));
}

export async function insertPriceSnapshot(entryId: string, price: number, provider: string, capturedAt = nowIso()) {
  await dbRun(
    `INSERT INTO price_snapshots (id, league_entry_id, captured_at, price, provider)
     VALUES (?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), entryId, capturedAt, price, provider]
  );
}

export function currencyFromSearch(value: FormDataEntryValue | null): Currency {
  return value === "KRW" ? "KRW" : "USD";
}

export function normalizeHistorical(points: PricePoint[], startPrice: number) {
  if (points.length === 0) return [];
  return points.map((point) => ({
    date: point.date,
    close: ((point.close - startPrice) / startPrice) * 100,
  }));
}
