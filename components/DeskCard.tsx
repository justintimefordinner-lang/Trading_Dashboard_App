import { headers } from "next/headers";
import { Card } from "@/components/ui";
import { deskHref, readDesk } from "@/lib/desk";

/** Link to the Spread Desk's own page. Renders nothing unless the optional desk
 *  container is running in this stack, so other installs never see it. */
export async function DeskCard() {
  const desk = await readDesk();
  if (!desk) return null;
  const href = deskHref((await headers()).get("host"));
  if (!href) return null;
  return (
    <a href={href} className="mt-2 block active:opacity-80">
      <Card className="flex items-center justify-between gap-3 bg-indigo-500/5 px-4 py-3 ring-1 ring-inset ring-indigo-500/25">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-indigo-200">Spread Desk</div>
          <div className="text-[11px] text-muted">Same-day SPX spreads on paper · both accounts, every trade and the agent&apos;s reasons</div>
        </div>
        <span className="shrink-0 text-sm font-medium text-indigo-300">Open ›</span>
      </Card>
    </a>
  );
}
