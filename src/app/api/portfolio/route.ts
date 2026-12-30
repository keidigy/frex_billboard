import { getCurrentUser, mustResetPassword } from "@/lib/auth";
import { getRebalancedPortfolioIndexSeries } from "@/lib/leagues";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || mustResetPassword(user)) return new Response(null, { status: 403 });
  return Response.json(await getRebalancedPortfolioIndexSeries(), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
