"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { registerLeagueEntryAction, type RegisterLeagueEntryState } from "@/lib/actions";
import type { League, LeagueEntry, SymbolSearchResult } from "@/lib/types";
import { LoadingOverlay } from "./LoadingOverlay";

import { formatDateTime, leagueTypeLabel } from "@/lib/format";

const initialRegisterState: RegisterLeagueEntryState = { ok: false };
export type MyEntry = Pick<LeagueEntry, "league_id" | "stock_name" | "symbol" | "currency" | "market" | "reason" | "updated_at">;
type Registration = League & { entry: MyEntry | null };
type Stock = Pick<SymbolSearchResult, "name" | "symbol" | "currency"> & { market: string };

function savedStock(entry: MyEntry | null): Stock | null {
  return entry && { name: entry.stock_name, symbol: entry.symbol, market: entry.market, currency: entry.currency };
}

export function SettingsClient({ leagues }: { leagues: Registration[] }) {
  const [league, setLeague] = useState(() => leagues.find(l => !l.entry) ?? leagues[0]);
  const [reason, setReason] = useState(league.entry?.reason ?? "");
  const editor = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SymbolSearchResult[]>([]);
  const [selected, setSelected] = useState<Stock | null>(() => savedStock(league.entry));
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [registerState, registerAction, registerPending] = useActionState(registerLeagueEntryAction, initialRegisterState);

  const registered = leagues.filter(l => l.entry).length;

  function choose(next: Registration) {
    setLeague(next);
    setSelected(savedStock(next.entry));
    setReason(next.entry?.reason ?? "");
    setError(null);
  }

  async function search() {
    const trimmed = query.trim();
    setSearched(true);
    setSelected(null);
    if (trimmed.length < 2) {
      setResults([]);
      setError("검색어는 2글자 이상 입력해 주세요.");
      return;
    }

    try {
      setError(null);
      const res = await fetch(`/api/markets/search?q=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as { results: SymbolSearchResult[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "검색 요청이 실패했습니다.");
      setResults(data.results ?? []);
    } catch (searchError) {
      setResults([]);
      setError(searchError instanceof Error ? searchError.message : "검색 요청이 실패했습니다.");
    }
  }

  return (
    <>
    <section className="card my-entries">
      <div className="registration-head">
        <h2>내 다음 리그 신청 내역</h2>
        <span className="status open">{registered} / {leagues.length} 등록</span>
        <span className="deadline">등록 마감 {formatDateTime(leagues[0].starts_at)} (KST)</span>
      </div>
      <div className="registration-row registration-labels" aria-hidden="true">
        <span>리그</span><span>선택 종목</span><span>신청 상태</span><span>최종 변경 (KST)</span>
      </div>
      {leagues.map(item => {
        const { entry } = item;
        const action = entry ? "변경" : "등록하기";
        const label = leagueTypeLabel(item.league_type) + " 리그";
        return (
          <div className="registration-row" key={item.id}>
            <div className="league-label"><strong>{label}</strong><small>{item.name}</small></div>
            <div className="my-stock">
              {entry ? <>
                <span className="stock-initial" aria-hidden="true">{entry.stock_name[0]}</span>
                <div>
                  <strong>{entry.stock_name}</strong>
                  <small>{entry.symbol} · {entry.market}</small>
                  {entry.reason?.trim() && item.league_type !== "S" && (
                    <details><summary>선정 사유 보기</summary><p>{entry.reason}</p></details>
                  )}
                </div>
              </> : "선택한 종목이 없습니다"}
            </div>
            <span className={entry ? "status registered" : "status"}>{entry ? "✓ 등록 완료" : "미등록"}</span>
            <span className="changed-at">{entry ? formatDateTime(entry.updated_at) : "–"}</span>
            <button type="button" aria-label={label + " " + action} className={entry ? "change-stock" : ""}
              onClick={() => {
                choose(item);
                editor.current?.scrollIntoView({ block: "start" });
                editor.current?.querySelector("input")?.focus({ preventScroll: true });
              }}>{action}</button>
          </div>
        );
      })}
      <div className="registration-foot">등록 마감 전까지 변경할 수 있습니다. 시작가는 리그 시작 시 자동 확정됩니다.</div>
    </section>
    <section className="two-column" ref={editor}>
      {(isPending || registerPending) && <LoadingOverlay />}
      <article className="card">
        <h2>종목 검색</h2>
        <div className="search-row">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isPending) {
                event.preventDefault();
                startTransition(search);
              }
            }}
            placeholder="종목명 또는 티커"
          />
          <button type="button" onClick={() => startTransition(search)} disabled={isPending}>
            {isPending ? "검색 중..." : "검색"}
          </button>
        </div>
        {error ? (
          <p className="inline-error" role="alert">
            {error}
          </p>
        ) : null}
        {searched && !isPending && !error && results.length === 0 ? <p className="empty">검색 결과가 없습니다.</p> : null}
        <div className="result-list">
          {!isPending && results.map((item) => (
            <button key={`${item.source}-${item.symbol}`} type="button" className={selected?.symbol === item.symbol ? "result selected" : "result"} onClick={() => setSelected(item)}>
              <strong>{item.displaySymbol}</strong>
              <span>{item.name}</span>
              <small>
                {item.market} · {item.currency} · {item.source}
              </small>
            </button>
          ))}
        </div>
      </article>

      <article className="card">
        <h2>{leagueTypeLabel(league.league_type)} 리그 종목 {league.entry ? "변경" : "등록"}</h2>
        <form action={registerAction} className="form-stack">
          <label>
            리그
            <select name="leagueId" value={league.id} onChange={event => choose(leagues[event.target.selectedIndex])}>
              {leagues.map((league) => (
                <option key={league.id} value={league.id}>
                  {leagueTypeLabel(league.league_type)} 리그 · {league.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            선택 종목
            <input value={selected ? selected.name + " (" + selected.symbol + ")" : ""} readOnly placeholder="종목을 선택해 주세요" />
          </label>
          <input type="hidden" name="stockName" value={selected?.name ?? ""} />
          <input type="hidden" name="symbol" value={selected?.symbol ?? ""} />
          <input type="hidden" name="market" value={selected?.market ?? "US"} />
          <input type="hidden" name="currency" value={selected?.currency ?? "USD"} />
          <details key={league.id}><summary>자동 조회 실패 시 임시 보정가</summary>
            <input name="startPrice" type="number" min="0" step="0.01" placeholder="선택 입력" aria-label="임시 보정가" />
          </details>
          <label>
            선정 사유
            <textarea value={reason} onChange={event => setReason(event.target.value)} name="reason" rows={3} placeholder="중기/장기는 20byte 이상 필수" />
          </label>
          {!registerState.ok && registerState.leagueId === league.id && registerState.error ? (
            <p className="inline-error" role="alert">
              {registerState.error}
            </p>
          ) : null}
          <button type="submit" disabled={!selected || registerPending}>
            {registerPending ? "등록 중..." : league.entry ? "변경하기" : "등록하기"}
          </button>
        </form>
      </article>
    </section>
    </>
  );
}
