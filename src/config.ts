export interface PanikConfig {
  port: number;
  host: string;
  dbPath: string;
  apiToken: string;
  publicUrl: string;
  ntfyUrl: string;
  ntfyTopic: string;
  ntfyToken: string;
  defaultLeaseMinutes: number;
}

function parseIntOr(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): PanikConfig {
  return {
    port: parseIntOr(env.PORT, 4911),
    host: env.HOST?.trim() || "0.0.0.0",
    dbPath: env.DB_PATH?.trim() || "./data/panik.db",
    apiToken: env.PANIK_API_TOKEN?.trim() || "",
    publicUrl: (env.PANIK_PUBLIC_URL?.trim() || "http://localhost:4911").replace(/\/+$/, ""),
    ntfyUrl: (env.NTFY_URL?.trim() || "").replace(/\/+$/, ""),
    ntfyTopic: env.NTFY_TOPIC?.trim() || "homelab-alerts",
    ntfyToken: env.NTFY_TOKEN?.trim() || "",
    defaultLeaseMinutes: parseIntOr(env.DEFAULT_LEASE_MINUTES, 30),
  };
}
