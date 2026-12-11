import type { PanikStore } from "./db.ts";
import {
  type AutonomyTier,
  AutonomyTierSchema,
  type Card,
  type CardKind,
  CardKindSchema,
  type CardSeverity,
  CardSeveritySchema,
} from "./types.ts";

export interface WebhookResult {
  action: "filed" | "deduplicated" | "resolved" | "ignored";
  card: Card | null;
  notify: boolean;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function str(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function inferHost(text: string | undefined, fallback = "fleet"): string {
  if (!text) return fallback;
  const lower = text.toLowerCase();
  for (const known of ["fx505", "yeti", "kpc", "rpi", "pi", "m1", "m2", "glowdesk", "oracle"]) {
    if (lower.includes(known)) {
      return known === "pi" ? "rpi" : known === "kpc" ? "yeti" : known;
    }
  }
  return fallback;
}

export function handleUptimeKumaWebhook(
  store: PanikStore,
  payload: Record<string, unknown>,
): WebhookResult {
  const monitor = (payload.monitor as Record<string, unknown> | undefined) ?? {};
  const heartbeat = (payload.heartbeat as Record<string, unknown> | undefined) ?? {};

  const monitorName =
    str(monitor.name) ?? str(payload.monitorName) ?? str(payload.name) ?? "Unnamed Monitor";
  const monitorId = monitor.id !== undefined ? String(monitor.id) : slugify(monitorName);
  const monitorUrl = str(monitor.url) ?? str(monitor.hostname);
  const msg = str(heartbeat.msg) ?? str(payload.msg) ?? "";

  const statusVal = heartbeat.status ?? payload.status;
  const isUp =
    statusVal === 1 ||
    statusVal === "1" ||
    statusVal === true ||
    String(statusVal).toUpperCase() === "UP";
  const isDown =
    statusVal === 0 ||
    statusVal === "0" ||
    statusVal === false ||
    String(statusVal).toUpperCase() === "DOWN";

  const fingerprint = `uptime-kuma:${monitorId}`;
  const host = inferHost(`${monitorName} ${monitorUrl ?? ""}`, "rpi");

  if (isUp) {
    const resolved = store.resolveByFingerprint(fingerprint, {
      actor: "uptime-kuma",
      fixSummary: `Monitor ${monitorName} recovered (UP)${msg ? `: ${msg}` : ""}`,
    });
    return {
      action: resolved ? "resolved" : "ignored",
      card: resolved,
      notify: false,
    };
  }

  if (!isDown && !msg) {
    return { action: "ignored", card: null, notify: false };
  }

  const summaryParts = [
    `Uptime Kuma reported **${monitorName}** is DOWN.`,
    monitorUrl ? `Target: \`${monitorUrl}\`` : "",
    msg ? `Message: ${msg}` : "",
  ].filter(Boolean);

  const { card, deduplicated } = store.fileCard({
    title: `${monitorName} is DOWN`,
    summary: summaryParts.join("\n"),
    kind: "service_down",
    severity: "p1",
    host,
    service: monitorName,
    source: "uptime-kuma",
    fingerprint,
    autonomy: "auto",
    tags: ["uptime-kuma", "probe"],
  });

  return {
    action: deduplicated ? "deduplicated" : "filed",
    card,
    notify: !deduplicated,
  };
}

const BESZEL_RESOLVED_RE =
  /\b(resolved|back to normal|recovered|below threshold|returned to normal|is back up|connection restored|is up)\b/i;

function inferBeszelMetric(text: string): string {
  if (/\bcpu\b/i.test(text)) return "cpu";
  if (/\b(memory|ram|swap)\b/i.test(text)) return "memory";
  if (/\b(disk|disks|storage|filesystem)\b/i.test(text)) return "disk";
  if (/\b(temp|temps|temperature|thermal)\b/i.test(text)) return "temp";
  if (/\b(bandwidth|network|traffic)\b/i.test(text)) return "bandwidth";
  if (/\bload\b/i.test(text)) return "load";
  if (/\bbattery\b/i.test(text)) return "battery";
  if (/\b(status|connection|disconnect(?:ed)?|offline|down|up)\b/i.test(text)) return "status";
  return "health";
}

export function handleBeszelWebhook(
  store: PanikStore,
  payload: Record<string, unknown>,
): WebhookResult {
  const rawTitle = str(payload.title);
  const rawMessage = str(payload.message) ?? str(payload.body) ?? str(payload.description);
  const combinedText = `${rawTitle ?? ""} ${rawMessage ?? ""}`.trim();

  const host =
    str(payload.host) ??
    str(payload.system) ??
    str(payload.hostname) ??
    (inferHost(rawTitle, "") || inferHost(rawMessage, "fleet"));
  const metric = str(payload.metric) ?? str(payload.alert) ?? inferBeszelMetric(combinedText);
  const title = rawTitle ?? `${host}: ${metric} alert`;
  const message = rawMessage ?? JSON.stringify(payload);

  const stateRaw = str(payload.state) ?? str(payload.status);
  const fingerprint = str(payload.fingerprint) ?? `beszel:${host}:${slugify(metric)}`;

  const isResolved =
    (stateRaw !== undefined &&
      ["ok", "resolved", "normal", "up"].includes(stateRaw.toLowerCase())) ||
    BESZEL_RESOLVED_RE.test(combinedText);

  if (isResolved) {
    const resolved = store.resolveByFingerprint(fingerprint, {
      actor: "beszel",
      fixSummary: `Beszel alert cleared (${metric}): ${message}`,
    });
    return { action: resolved ? "resolved" : "ignored", card: resolved, notify: false };
  }

  const rawSev = str(payload.severity)?.toLowerCase();
  const severity: CardSeverity = CardSeveritySchema.safeParse(rawSev).success
    ? (rawSev as CardSeverity)
    : /critical|100%|full|oom|down/i.test(`${title} ${message}`)
      ? "p1"
      : "p2";

  const { card, deduplicated } = store.fileCard({
    title,
    summary: message,
    kind: "host_health",
    severity,
    host,
    service: metric,
    source: "beszel",
    fingerprint,
    autonomy: "ask",
    tags: ["beszel", metric.toLowerCase()],
  });

  return {
    action: deduplicated ? "deduplicated" : "filed",
    card,
    notify: !deduplicated && (severity === "p0" || severity === "p1"),
  };
}

export function handleWatchtowerWebhook(
  store: PanikStore,
  payload: Record<string, unknown>,
): WebhookResult {
  const host = str(payload.host) ?? str(payload.hostname) ?? "fleet";
  const service =
    str(payload.service) ??
    str(payload.container) ??
    str(payload.image) ??
    "containers";
  const title =
    str(payload.title) ?? `${host}: ${service} update available`;
  const message =
    str(payload.message) ??
    str(payload.body) ??
    `Watchtower reported an available or pending update for ${service} on ${host}.`;

  const fingerprint = str(payload.fingerprint) ?? `update:${host}:${slugify(service)}`;
  const { card, deduplicated } = store.fileCard({
    title,
    summary: message,
    kind: "update",
    severity: "p3",
    host,
    service,
    source: "watchtower",
    fingerprint,
    autonomy: "auto",
    tags: ["watchtower", "update"],
  });

  return {
    action: deduplicated ? "deduplicated" : "filed",
    card,
    notify: false,
  };
}

export function handleGenericWebhook(
  store: PanikStore,
  payload: Record<string, unknown>,
): WebhookResult {
  const action = str(payload.action)?.toLowerCase() ?? "open";
  const fingerprint = str(payload.fingerprint);

  if (action === "resolve" && fingerprint) {
    const resolved = store.resolveByFingerprint(fingerprint, {
      actor: str(payload.actor) ?? str(payload.source) ?? "webhook",
      fixSummary: str(payload.fixSummary) ?? str(payload.message) ?? "Resolved via webhook",
    });
    return { action: resolved ? "resolved" : "ignored", card: resolved, notify: false };
  }

  const title = str(payload.title) ?? str(payload.subject) ?? "Homelab Alert";
  const summary = str(payload.summary) ?? str(payload.message) ?? str(payload.body) ?? "";
  const host = str(payload.host) ?? inferHost(`${title} ${summary}`, "fleet");
  const rawKind = str(payload.kind);
  const kind: CardKind = CardKindSchema.safeParse(rawKind).success
    ? (rawKind as CardKind)
    : "manual";
  const rawSev = str(payload.severity)?.toLowerCase();
  const severity: CardSeverity = CardSeveritySchema.safeParse(rawSev).success
    ? (rawSev as CardSeverity)
    : "p2";
  const rawAutonomy = str(payload.autonomy)?.toLowerCase();
  const autonomy: AutonomyTier = AutonomyTierSchema.safeParse(rawAutonomy).success
    ? (rawAutonomy as AutonomyTier)
    : "ask";

  const tags = Array.isArray(payload.tags)
    ? payload.tags.map(String).filter(Boolean)
    : [];

  const { card, deduplicated } = store.fileCard({
    title,
    summary,
    kind,
    severity,
    host,
    service: str(payload.service) ?? null,
    source: str(payload.source) ?? "webhook",
    fingerprint: fingerprint ?? null,
    autonomy,
    tags,
  });

  return {
    action: deduplicated ? "deduplicated" : "filed",
    card,
    notify: !deduplicated && (severity === "p0" || severity === "p1"),
  };
}
