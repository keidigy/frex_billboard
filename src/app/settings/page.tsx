import { SubmitButton } from "@/components/SubmitButton";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { SettingsClient, type MyEntry } from "@/components/SettingsClient";
import { changePasswordAction } from "@/lib/actions";
import { getCurrentUser, redirectIfPasswordResetRequired } from "@/lib/auth";
import { countUsers, dbAll } from "@/lib/db";
import { getRegistrableLeagues } from "@/lib/leagues";

export const dynamic = "force-dynamic";

type SettingsSearchParams = {
  entryStatus?: string;
  leagueName?: string;
  submittedAt?: string;
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<SettingsSearchParams>;
}) {
  const user = await getCurrentUser();
  if (!user && (await countUsers()).count === 0) redirect("/setup");
  if (!user) redirect("/login");
  redirectIfPasswordResetRequired(user);
  const params = await searchParams;
  const leagues = await getRegistrableLeagues();

  const entries = leagues.length ? await dbAll<MyEntry>(
    `SELECT league_id, stock_name, symbol, market, currency, reason, updated_at
     FROM league_entries WHERE user_id = ? AND league_id IN (${leagues.map(() => "?").join(",")})`,
    [user.id, ...leagues.map(l => l.id)]
  ) : [];
  const registrations = leagues.map(league => ({
    ...league, entry: entries.find(entry => entry.league_id === league.id) ?? null,
  }));
  const saved = registrations.find(l => l.name === params.leagueName && l.entry && l.entry.updated_at === params.submittedAt);

  return (
    <AppShell user={user}>
      <div className="settings-page">
        <h1>설정 및 종목 등록</h1>
        {saved?.entry && (params.entryStatus === "updated" || params.entryStatus === "created") && (
          <p className="inline-success" role="status">
            {saved.name}에 {saved.entry.stock_name} ({saved.entry.symbol}) {params.entryStatus === "updated" ? "수정" : "등록"} 완료.
          </p>
        )}
        {leagues.length ? (
          <SettingsClient key={registrations.map(l => l.id + l.entry?.updated_at).join(",")} leagues={registrations} />
        ) : (
          <section className="card">
            <h2>내 다음 리그 신청 내역</h2>
            <p className="empty">현재 등록 가능한 리그가 없습니다.</p>
          </section>
        )}
        <details className="card password-options">
          <summary>비밀번호 변경</summary>
          <form action={changePasswordAction} className="form-stack">
            <label>
              현재 비밀번호
              <input name="currentPassword" type="password" required />
            </label>
            <label>
              새 비밀번호
              <input name="newPassword" type="password" minLength={8} required />
            </label>
            <label>
              새 비밀번호 확인
              <input name="newPasswordConfirm" type="password" minLength={8} required />
            </label>
            <SubmitButton>변경</SubmitButton>
          </form>
        </details>
      </div>
    </AppShell>
  );
}
