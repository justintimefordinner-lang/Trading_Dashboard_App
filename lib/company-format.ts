// Number formats shared by the Company check page and its chart.
export const DASH = "—";

export function big(v: number | null, cur: string): string {
  if (v == null) return DASH;
  const a = Math.abs(v);
  const [d, u] = a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  const n = a / d;
  return `${v < 0 ? "−" : ""}${cur === "USD" ? "$" : `${cur} `}${n.toFixed(n >= 100 ? 0 : 1)}${u}`;
}
export const px = (v: number | null, cur: string) =>
  v == null ? DASH : `${cur === "USD" ? "$" : `${cur} `}${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const mult = (v: number | null) => (v == null ? DASH : v <= 0 ? "Loss" : v.toFixed(1));
