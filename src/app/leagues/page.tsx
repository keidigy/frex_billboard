import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getCurrentUser, redirectIfPasswordResetRequired } from "@/lib/auth";
import { countUsers } from "@/lib/db";
import { formatDateTime, formatMoney, formatPct, leagueTypeLabel } from "@/lib/format";
import { getLeagueViews, getStartedLeagues } from "@/lib/leagues";

export const dynamic = "force-dynamic";

export default async function LeaguesPage() {
  const user = await getCurrentUser();
  if (!user && (await countUsers()).count === 0) redirect("/setup");
  if (!user) redirect("/login");
  redirectIfPasswordResetRequired(user);
  const leagues = await getStartedLeagues();
  const leagueViews = await getLeagueViews(leagues);

  return (
    <AppShell user={user}>
      <section className="history-layout">
        <aside className="league-index">
          <h2>리그 인덱스</h2>
          {leagueViews.map(({ league }) => (
            <a key={league.id} href={`#${league.id}`}>
              {league.name}
            </a>
          ))}
        </aside>
        <div className="league-results">
          {leagueViews.map(({ league, rows }) => {
            return (
              <article className="card" id={league.id} key={league.id}>
                <p className="eyebrow">{league.name}</p>
                <h2>{leagueTypeLabel(league.league_type)} 리그 결과</h2>
                <p className="league-period subtle">
                  <span>진행 기간 (KST)</span>
                  <span><time dateTime={league.starts_at}>{formatDateTime(league.starts_at)}</time> ~</span>
                  <time dateTime={league.ends_at}>{formatDateTime(league.ends_at)}</time>
                </p>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>순위</th>
                        <th>사용자</th>
                        <th>종목</th>
                        <th>시작금액</th>
                        <th>기준금액</th>
                        <th>수익률</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        if (row.kind === "inactive") {
                          return (
                            <tr key={`${league.id}-${row.user_id}`} className="inactive-rank">
                              <td>-</td>
                              <td>{row.real_name}</td>
                              <td>
                                {row.status} <small>{row.status === "실격" ? "종목 미등록" : "등록 대기"}</small>
                              </td>
                              <td>-</td>
                              <td>-</td>
                              <td>-</td>
                            </tr>
                          );
                        }

                        if (row.kind === "pending") {
                          const entry = row.entry;
                          return (
                            <tr key={entry.id} className="inactive-rank">
                              <td>예정</td>
                              <td>{entry.real_name}</td>
                              <td>
                                {entry.stock_name} <small>{entry.symbol} · {row.status}</small>
                              </td>
                              <td>확정 대기</td>
                              <td>-</td>
                              <td>-</td>
                            </tr>
                          );
                        }

                        const entry = row.entry;
                        return (
                          <tr key={entry.id}>
                            <td>{entry.rank}</td>
                            <td>{entry.real_name}</td>
                            <td>
                              {entry.stock_name} <small>{entry.symbol}</small>
                            </td>
                            <td>{formatMoney(entry.start_price, entry.currency)}</td>
                            <td>{formatMoney(entry.basisPrice, entry.currency)}</td>
                            <td className={entry.returnPct >= 0 ? "up" : "down"}>{formatPct(entry.returnPct)}</td>
                          </tr>
                        );
                      })}
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="empty-cell">
                            아직 승인된 참가자가 없습니다.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </AppShell>
  );
}
