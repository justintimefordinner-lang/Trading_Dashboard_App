// Save which accounts the trader runs as one book ("Combine accounts" on the
// Trader page). Only answers when the trader service is present, like the page.
import { demoBlocked } from "@/lib/demo";
import { readLiveSnapshot } from "@/lib/snapshot";
import { saveTraderGroups, traderPresent, type TraderGroup } from "@/lib/trader";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  if (!traderPresent()) return Response.json({ ok: false, error: "The trader isn't set up." }, { status: 404 });
  let body: { groups?: unknown };
  try {
    body = (await req.json()) as { groups?: unknown };
  } catch {
    return Response.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }
  if (!Array.isArray(body.groups)) return Response.json({ ok: false, error: "Missing groups." }, { status: 400 });
  const known = new Set((readLiveSnapshot()?.accounts ?? []).map((a) => a.id));
  const used = new Set<string>();
  const ids = new Set<string>();
  const groups: TraderGroup[] = [];
  for (const raw of body.groups as Partial<TraderGroup>[]) {
    const label = typeof raw?.label === "string" ? raw.label.trim().slice(0, 40) : "";
    const accounts = [...new Set(Array.isArray(raw?.accounts) ? raw.accounts.filter((a): a is string => typeof a === "string") : [])];
    if (!label) return Response.json({ ok: false, error: "Give the combined accounts a name." }, { status: 400 });
    if (accounts.length < 2) return Response.json({ ok: false, error: "Pick two or more accounts." }, { status: 400 });
    if (accounts.some((a) => !known.has(a))) return Response.json({ ok: false, error: "One of those accounts is no longer here." }, { status: 400 });
    if (accounts.some((a) => used.has(a))) return Response.json({ ok: false, error: "An account can be combined only once." }, { status: 400 });
    accounts.forEach((a) => used.add(a));
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "accounts";
    let id = typeof raw?.id === "string" && /^group-[a-z0-9-]+$/.test(raw.id) ? raw.id : `group-${slug}`;
    for (let n = 2; ids.has(id) || known.has(id); n++) id = `group-${slug}-${n}`;
    ids.add(id);
    groups.push({ id, label, accounts });
  }
  try {
    saveTraderGroups(groups);
  } catch {
    return Response.json({ ok: false, error: "Could not save." }, { status: 500 });
  }
  return Response.json({ ok: true, groups });
}
