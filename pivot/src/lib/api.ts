import type { HintRequest, HintResponse } from "../../shared/types";

export interface Health {
  ok: boolean;
  provider: string;
  model: string;
  judgeModel?: string | null;
  note: string | null;
}

export async function fetchHealth(): Promise<Health | null> {
  try {
    const r = await fetch("/api/health");
    return r.ok ? ((await r.json()) as Health) : null;
  } catch {
    return null;
  }
}

export async function requestHint(req: HintRequest): Promise<HintResponse> {
  const r = await fetch("/api/hint", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal: AbortSignal.timeout(45_000), // the server answers within 30 s; this covers a hung connection
  });
  if (!r.ok) throw new Error(`Hint request failed (${r.status})`);
  return (await r.json()) as HintResponse;
}
