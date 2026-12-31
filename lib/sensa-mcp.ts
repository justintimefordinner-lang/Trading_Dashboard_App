// The connection to the Sensa Market MCP server: just enough of streamable HTTP
// to list its tools and call them with the saved token. No model is involved.
//
// The server cuts a tool's text answer at 60,000 characters. Most tools also send
// structured content, which is whole; callers that get text only must read what
// they need out of a cut answer.
//
// Server-only.
import { SENSA_MCP_URL, sensaAccessToken } from "./sensa-auth";

const PROTOCOL = "2025-06-18";

export type Row = Record<string, unknown>;

export interface ToolAnswer {
  data: Row; // structured content, or the text parsed as JSON; {} when neither
  text: string; // the raw text part, possibly cut by the server
}

export interface SensaTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export class SensaRefused extends Error {
  constructor(label = "Sensa Market") {
    super(`${label} refused the saved sign-in.`);
  }
}

export class SensaMcp {
  private session: string | null = null;
  private nextId = 1;
  constructor(
    private readonly token: string,
    // Another MCP server speaks the same protocol (see lib/forecaster.ts).
    private readonly url: string = SENSA_MCP_URL,
    private readonly label: string = "Sensa Market",
  ) {}

  private async post(method: string, params: unknown, notify = false): Promise<Row> {
    const body: Row = { jsonrpc: "2.0", method };
    if (params !== undefined) body.params = params;
    if (!notify) body.id = this.nextId++;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
    };
    if (this.session) headers["Mcp-Session-Id"] = this.session;
    const res = await fetch(this.url, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(90_000) });
    if (res.status === 401) throw new SensaRefused(this.label);
    if (!res.ok) throw new Error(`${this.label} answered ${res.status}.`);
    const session = res.headers.get("mcp-session-id");
    if (session) this.session = session;
    if (notify) return {};
    const text = await res.text();
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      // The answer is the last data: line that carries a result or an error.
      let answer: Row = {};
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("data:")) continue;
        try {
          const msg = JSON.parse(line.slice(5).trim()) as Row;
          if (msg && typeof msg === "object" && ("result" in msg || "error" in msg)) answer = msg;
        } catch {
          /* not a JSON line */
        }
      }
      return answer;
    }
    try {
      const parsed = JSON.parse(text) as Row;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  async open(): Promise<void> {
    const opened = await this.post("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "portfolio-dashboard", version: "1" } });
    if (!("result" in opened)) throw new Error(`${this.label} did not open a session.`);
    await this.post("notifications/initialized", undefined, true);
  }

  /** Every tool the server offers, following its paging. */
  async listTools(): Promise<SensaTool[]> {
    const out: SensaTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const msg = await this.post("tools/list", cursor ? { cursor } : {});
      if ("error" in msg) throw new Error(`tools/list: ${JSON.stringify(msg.error).slice(0, 160)}`);
      const result = (msg.result ?? {}) as Row;
      for (const t of Array.isArray(result.tools) ? (result.tools as Row[]) : []) {
        if (t && typeof t.name === "string") out.push({ name: t.name, description: typeof t.description === "string" ? t.description : "", inputSchema: t.inputSchema ?? null });
      }
      cursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  }

  /** One tool call, exactly as the server answered it. */
  async callRaw(name: string, args: Row): Promise<Row> {
    const msg = await this.post("tools/call", { name, arguments: args });
    if ("error" in msg) throw new Error(`${name}: ${JSON.stringify(msg.error).slice(0, 160)}`);
    return (msg.result ?? {}) as Row;
  }

  async call(name: string, args: Row): Promise<ToolAnswer> {
    const result = await this.callRaw(name, args);
    if (result.isError) throw new Error(`${name} failed at ${this.label}.`);
    let text = "";
    for (const part of Array.isArray(result.content) ? (result.content as Row[]) : []) {
      if (part && part.type === "text" && typeof part.text === "string") {
        text = part.text;
        break;
      }
    }
    const structured = result.structuredContent as Row | undefined;
    if (structured && typeof structured === "object") {
      const data = (structured.data ?? structured) as Row;
      if (data && typeof data === "object") return { data, text };
    }
    try {
      const parsed = JSON.parse(text) as Row;
      if (parsed && typeof parsed === "object") return { data: parsed, text };
    } catch {
      /* cut short by the server, or not JSON */
    }
    return { data: {}, text };
  }
}

/** An opened connection, or null when no Sensa sign-in is saved. */
export async function openSensa(): Promise<SensaMcp | null> {
  const token = sensaAccessToken();
  if (!token) return null;
  const mcp = new SensaMcp(token);
  await mcp.open();
  return mcp;
}
