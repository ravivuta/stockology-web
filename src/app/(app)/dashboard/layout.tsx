import { createClient } from "@/lib/supabase/server";
import { DashboardLastAppOpen } from "@/components/DashboardLastAppOpen";
import { syncStocksPmAuthUser, touchStocksPmLastAppOpen } from "@/lib/stocks-pm-account";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const dataUserId = await syncStocksPmAuthUser(supabase, user.id);
      await touchStocksPmLastAppOpen(supabase, dataUserId, "web", user.id);
    }
  } catch (error) {
    console.warn("[DashboardLayout] Failed to update last_app_open:", error);
  }

  return (
    <>
      <DashboardLastAppOpen />
      {children}
    </>
  );
}
