export interface PanikConfig {
  port: number;
  host: string;
  dbPath: string;
  apiToken: string;
  humanToken: string;
  publicUrl: string;
  ntfyUrl: string;
  ntfyTopic: string;
  ntfyToken: string;
  ntfyFlapCooldownMinutes: number;
  wikiHostAliases: Record<string, string>;
  defaultLeaseMinutes: number;
}

function parseIntOr(raw: string | undefined, fallback: number, min = 1): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function parseHostAliases(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  const aliases: Record<string, string> = {};
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const target = trimmed.slice(eq + 1).trim().toLowerCase();
    if (key && target) {
      aliases[key] = target;
    }
  }
  return aliases;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): PanikConfig {
  return {
    port: parseIntOr(env.PORT, 4911),
    host: env.HOST?.trim() || "0.0.0.0",
    dbPath: env.DB_PATH?.trim() || "./data/panik.db",
    apiToken: env.PANIK_API_TOKEN?.trim() || "",
    humanToken: env.PANIK_HUMAN_TOKEN?.trim() || "",
    publicUrl: (env.PANIK_PUBLIC_URL?.trim() || "http://localhost:4911").replace(/\/+$/, ""),
    ntfyUrl: (env.NTFY_URL?.trim() || "").replace(/\/+$/, ""),
    ntfyTopic: env.NTFY_TOPIC?.trim() || "homelab-alerts",
    ntfyToken: env.NTFY_TOKEN?.trim() || "",
    ntfyFlapCooldownMinutes: parseIntOr(env.NTFY_FLAP_COOLDOWN_MINUTES, 15, 0),
    wikiHostAliases: parseHostAliases(env.WIKI_HOST_ALIASES),
    defaultLeaseMinutes: parseIntOr(env.DEFAULT_LEASE_MINUTES, 30),
  };
}
