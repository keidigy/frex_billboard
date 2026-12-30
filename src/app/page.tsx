import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Dashboard } from "@/components/Dashboard";
import { getCurrentUser, redirectIfPasswordResetRequired } from "@/lib/auth";
import { countUsers } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user && (await countUsers()).count === 0) redirect("/setup");
  if (!user) redirect("/login");
  redirectIfPasswordResetRequired(user);

  return (
    <AppShell user={user}>
      <Dashboard user={user} />
    </AppShell>
  );
}
