// A look at what Sensa Market's tools offer and answer, for wiring them into the
// dashboard: GET lists the tools with their arguments; POST {tool, args} runs one
// read-only tool and returns its answer, shortened.
//
// The saved token never leaves the server. Only tools that read market data can be
// called: names that start with get_, list_ or search_, and nothing about the
// Sensa account itself.
import { demoBlocked } from "@/lib/demo";
import { isExampleMode } from "@/lib/example-mode";
import { openSensa, SensaRefused, type Row } from "@/lib/sensa-mcp";

export const dynamic = "force-dynamic";

const READ_ONLY = /^(get|list|search)_[a-z0-9_]+$/;
const ACCOUNT = /auth|account|strateg|workspace|workflow|watchlist|alert|profile|user/;
const DEFAULT_MAX = 6_000;
const HARD_MAX = 60_000;

async function guard(): Promise<Response | null> {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  if (await isExampleMode()) return Response.json({ ok: false, error: "Not available in Example mode." }, { status: 403 });
  return null;
}

function failure(err: unknown): Response {
  if (err instanceof SensaRefused) return Response.json({ ok: false, error: "Sensa Market refused the saved sign-in. Connect again in Settings." }, { status: 401 });
  return Response.json({ ok: false, error: err instanceof Error ? err.message.slice(0, 300) : "The call failed." }, { status: 502 });
}

/** Long arrays and strings shortened, so the shape of an answer can be read
 *  without the whole of it. */
function trim(value: unknown, rows: number, depth = 0): unknown {
  if (typeof value === "string") return value.length > 400 ? `${value.slice(0, 400)}… (${value.length} characters)` : value;
  if (Array.isArray(value)) {
    const kept = value.slice(0, rows).map((v) => trim(v, rows, depth + 1));
    return value.length > rows ? [...kept, `… ${value.length - rows} more of ${value.length}`] : kept;
  }
  if (value && typeof value === "object") {
    if (depth > 8) return "…";
    const entries = Object.entries(value as Row);
    const out: Row = {};
    for (const [k, v] of entries.slice(0, 60)) out[k] = trim(v, rows, depth + 1);
    if (entries.length > 60) out["…"] = `${entries.length - 60} more keys of ${entries.length}`;
    return out;
  }
  return value;
}

export async function GET() {
  const stop = await guard();
  if (stop) return stop;
  try {
    const mcp = await openSensa();
    if (!mcp) return Response.json({ ok: false, error: "Connect Sensa Market first." }, { status: 400 });
    const tools = await mcp.listTools();
    return Response.json({ ok: true, count: tools.length, tools });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: Request) {
  const stop = await guard();
  if (stop) return stop;
  const body = (await req.json().catch(() => ({}))) as { tool?: unknown; args?: unknown; rows?: unknown; max?: unknown };
  const tool = typeof body.tool === "string" ? body.tool : "";
  if (!READ_ONLY.test(tool) || ACCOUNT.test(tool)) return Response.json({ ok: false, error: "That tool cannot be called from here." }, { status: 400 });
  const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Row) : {};
  const rows = typeof body.rows === "number" && body.rows > 0 ? Math.min(200, Math.floor(body.rows)) : 3;
  const max = typeof body.max === "number" && body.max > 0 ? Math.min(HARD_MAX, Math.floor(body.max)) : DEFAULT_MAX;
  try {
    const mcp = await openSensa();
    if (!mcp) return Response.json({ ok: false, error: "Connect Sensa Market first." }, { status: 400 });
    const started = Date.now();
    const result = await mcp.callRaw(tool, args);
    let text = "";
    for (const part of Array.isArray(result.content) ? (result.content as Row[]) : []) {
      if (part && part.type === "text" && typeof part.text === "string") {
        text = part.text;
        break;
      }
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* cut short, or not JSON */
    }
    return Response.json({
      ok: true,
      tool,
      args,
      ms: Date.now() - started,
      isError: Boolean(result.isError),
      textLength: text.length,
      textIsJson: parsed != null,
      structured: result.structuredContent != null ? trim(result.structuredContent, rows) : null,
      // The text part: as JSON when it parses and there is no structured content, else its opening.
      text: result.structuredContent == null && parsed != null ? trim(parsed, rows) : text.slice(0, max),
    });
  } catch (err) {
    return failure(err);
  }
}
