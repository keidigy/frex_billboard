import Image from "next/image";
import { Crown, LogOut, Settings } from "lucide-react";
import logo from "@/app/frex.jpg";
import { SubmitButton } from "@/components/SubmitButton";
import { NavigationLink as Link } from "@/components/NavigationLink";
import type { User } from "@/lib/types";
import { logoutAction } from "@/lib/actions";

export function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <Link href="/" className="brand">
          <span className="brand-mark"><Image src={logo} width={60} height={60} alt="Frex" unoptimized /></span>
          <strong>Billboard</strong>
        </Link>
        <nav className="main-nav" aria-label="Primary">
          <Link href="/">대시보드</Link>
          <Link href="/rankings">역대 순위표</Link>
          <Link href="/leagues">역대 모든 리그 결과</Link>
        </nav>
        <div className="top-actions">
          <Link href="/settings" className="icon-link" aria-label="설정" title="설정">
            <Settings size={19} />
          </Link>
          {user.role === "admin" ? (
            <Link href="/admin" className="icon-link" aria-label="관리" title="관리">
              <Crown size={19} />
            </Link>
          ) : null}
          <form action={logoutAction}>
            <SubmitButton className="ghost-button">
              <LogOut size={15} /> 로그아웃
            </SubmitButton>
          </form>
        </div>
      </header>
      <main className="page">{children}</main>
    </div>
  );
}
