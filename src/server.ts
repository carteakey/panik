import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, type PanikConfig } from "./config.ts";
import { PanikError, PanikStore } from "./db.ts";
import { createPanikMcpServer } from "./mcp.ts";
import { notifyPanik } from "./ntfy.ts";
import { CardKindSchema, CardSeveritySchema, CardStatusSchema } from "./types.ts";
import {
  handleBeszelWebhook,
  handleGenericWebhook,
  handleUptimeKumaWebhook,
  handleWatchtowerWebhook,
  type WebhookResult,
} from "./webhooks.ts";
import { renderWikiIncident } from "./wiki-export.ts";

const UI_HTML = readFileSync(join(import.meta.dir, "ui", "index.html"), "utf8");
const LOGO_SVG = readFileSync(join(import.meta.dir, "..", "assets", "logo.svg"), "utf8");
const SKILL_MD = readFileSync(join(import.meta.dir, "..", "skills", "panik", "SKILL.md"), "utf8");

const MCP_TOOL_NAMES = [
  "panik_stats",
  "panik_feed",
  "panik_list",
  "panik_get",
  "panik_file",
  "panik_claim",
  "panik_release",
  "panik_add_evidence",
  "panik_request_approval",
  "panik_set_status",
  "panik_resolve",
  "panik_export_wiki",
];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new PanikError("BAD_JSON", "Request body must be a JSON object", 400);
  } catch (err) {
    if (err instanceof PanikError) throw err;
    throw new PanikError("BAD_JSON", "Invalid JSON body", 400);
  }
}

function isAuthorized(req: Request, config: PanikConfig): boolean {
  if (!config.apiToken) return true;
  const auth = req.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ") && auth.slice(7).trim() === config.apiToken) {
    return true;
  }
  const headerToken = req.headers.get("x-panik-token")?.trim();
  return headerToken === config.apiToken;
}

function maybeNotifyWebhook(config: PanikConfig, result: WebhookResult): void {
  if (!result.notify || !result.card) return;
  const card = result.card;
  void notifyPanik(config, {
    title: `[PANIK ${card.severity.toUpperCase()}] ${card.title}`,
    message: `${card.id} on ${card.host}: ${card.summary || card.title}`,
    priority: card.severity === "p0" ? "urgent" : "high",
    tags: ["rotating_light", card.host],
    clickUrl: `${config.publicUrl}/#${card.id}`,
  });
}

export function createApp(opts: { store: PanikStore; config: PanikConfig }) {
  const { store, config } = opts;

  return async function fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method.toUpperCase();

    try {
      if (method === "GET" && path === "/healthz") {
        const stats = store.getStats();
        return json({
          ok: true,
          service: "panik",
          vibe: stats.vibe,
          quip: stats.quip,
          total_open: stats.total_open,
        });
      }

      if (method === "GET" && path === "/") {
        return new Response(UI_HTML, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (method === "GET" && (path === "/favicon.svg" || path === "/logo.svg")) {
        return new Response(LOGO_SVG, {
          status: 200,
          headers: {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (method === "GET" && path === "/skill") {
        return new Response(SKILL_MD, {
          status: 200,
          headers: { "Content-Type": "text/markdown; charset=utf-8" },
        });
      }

      if (method === "GET" && path === "/mcp") {
        const accept = req.headers.get("accept") ?? "";
        if (!accept.includes("text/event-stream")) {
          return json({
            name: "panik",
            version: "0.1.0",
            transport: "streamable-http",
            endpoint: `${config.publicUrl}/mcp`,
            auth_required: Boolean(config.apiToken),
            skill_url: `${config.publicUrl}/skill`,
            ui_url: `${config.publicUrl}/`,
            tools: MCP_TOOL_NAMES,
          });
        }
      }

      if (!isAuthorized(req, config)) {
        return json({ error: "UNAUTHORIZED", message: "Missing or invalid token" }, 401);
      }

      if (path === "/mcp") {
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        const mcpServer = createPanikMcpServer(store, config);
        await mcpServer.connect(transport);
        return await transport.handleRequest(req);
      }

      if (method === "GET" && path === "/api/stats") {
        return json(store.getStats());
      }

      if (method === "POST" && path === "/api/ntfy/test") {
        if (!config.ntfyUrl) {
          return json({
            ok: false,
            configured: false,
            message: "NTFY_URL is not configured",
          });
        }
        const ok = await notifyPanik(config, {
          title: "[panik] ntfy test",
          message: "Test push from panik — if you see this, alerts are wired.",
          priority: "default",
          tags: ["white_check_mark", "bell"],
          clickUrl: config.publicUrl,
        });
        return json({
          ok,
          configured: true,
          topic: config.ntfyTopic,
        });
      }

      if (method === "GET" && path === "/api/events") {
        const afterParam = url.searchParams.get("after");
        const limitParam = url.searchParams.get("limit");
        return json(
          store.listEvents({
            afterId: afterParam ? Number.parseInt(afterParam, 10) : 0,
            limit: limitParam ? Number.parseInt(limitParam, 10) : 50,
          }),
        );
      }

      if (method === "GET" && path === "/api/cards") {
        const statusParam = url.searchParams.get("status") ?? undefined;
        const kindParam = url.searchParams.get("kind") ?? undefined;
        const sevParam = url.searchParams.get("severity") ?? undefined;
        const limitParam = url.searchParams.get("limit");

        const cards = store.listCards({
          status: statusParam ? CardStatusSchema.parse(statusParam) : undefined,
          host: url.searchParams.get("host") ?? undefined,
          kind: kindParam ? CardKindSchema.parse(kindParam) : undefined,
          severity: sevParam ? CardSeveritySchema.parse(sevParam) : undefined,
          claimedBy: url.searchParams.get("claimedBy") ?? undefined,
          search: url.searchParams.get("search") ?? undefined,
          includeKalm: url.searchParams.get("includeKalm") === "true",
          limit: limitParam ? Number.parseInt(limitParam, 10) : 100,
        });
        return json({ cards });
      }

      if (method === "POST" && path === "/api/cards") {
        const body = await readJsonBody(req);
        const result = store.fileCard(body as Parameters<PanikStore["fileCard"]>[0]);
        if (!result.deduplicated && (result.card.severity === "p0" || result.card.severity === "p1")) {
          void notifyPanik(config, {
            title: `[PANIK ${result.card.severity.toUpperCase()}] ${result.card.title}`,
            message: `${result.card.id} on ${result.card.host}: ${result.card.summary || result.card.title}`,
            priority: result.card.severity === "p0" ? "urgent" : "high",
            tags: ["rotating_light", result.card.host],
            clickUrl: `${config.publicUrl}/#${result.card.id}`,
          });
        }
        return json(result, result.deduplicated ? 200 : 201);
      }

      const cardMatch = path.match(/^\/api\/cards\/([^/]+)(?:\/([^/]+))?$/);
      if (cardMatch) {
        const id = decodeURIComponent(cardMatch[1]);
        const sub = cardMatch[2];

        if (method === "GET" && !sub) {
          const detail = store.getCard(id);
          if (!detail) return json({ error: "NOT_FOUND", message: `Card ${id} not found` }, 404);
          return json(detail);
        }
        if (method === "PATCH" && !sub) {
          const body = await readJsonBody(req);
          return json({ card: store.updateCard(id, body) });
        }
        if (method === "GET" && sub === "wiki") {
          const detail = store.getCard(id);
          if (!detail) return json({ error: "NOT_FOUND", message: `Card ${id} not found` }, 404);
          return json(renderWikiIncident(detail));
        }
        if (method === "POST" && sub === "claim") {
          const body = await readJsonBody(req);
          return json({ card: store.claimCard(id, body as Parameters<PanikStore["claimCard"]>[1]) });
        }
        if (method === "POST" && sub === "release") {
          const body = await readJsonBody(req);
          return json({
            card: store.releaseCard(id, body as Parameters<PanikStore["releaseCard"]>[1]),
          });
        }
        if (method === "POST" && sub === "evidence") {
          const body = await readJsonBody(req);
          return json(store.addEvidence(id, body as Parameters<PanikStore["addEvidence"]>[1]));
        }
        if (method === "POST" && sub === "approvals") {
          const body = await readJsonBody(req);
          const result = store.requestApproval(
            id,
            body as Parameters<PanikStore["requestApproval"]>[1],
          );
          void notifyPanik(config, {
            title: `[PANIK Approval Needed] ${result.card.id}: ${result.approval.action}`,
            message: `${result.approval.requested_by} (${result.approval.risk} risk): ${result.approval.plan}`,
            priority: result.approval.risk === "high" ? "urgent" : "high",
            tags: ["warning", "raising_hand"],
            clickUrl: `${config.publicUrl}/#${result.card.id}`,
          });
          return json(result, 201);
        }
        if (method === "POST" && sub === "status") {
          const body = await readJsonBody(req);
          return json({ card: store.setStatus(id, body as Parameters<PanikStore["setStatus"]>[1]) });
        }
        if (method === "POST" && sub === "resolve") {
          const body = await readJsonBody(req);
          return json({
            card: store.resolveCard(id, body as Parameters<PanikStore["resolveCard"]>[1]),
          });
        }
        if (method === "POST" && sub === "reopen") {
          const body = await readJsonBody(req);
          const actor = typeof body.actor === "string" ? body.actor : "human";
          const note = typeof body.note === "string" ? body.note : undefined;
          return json({ card: store.reopenCard(id, actor, note) });
        }
      }

      const approvalMatch = path.match(/^\/api\/approvals\/(\d+)\/decide$/);
      if (method === "POST" && approvalMatch) {
        const approvalId = Number.parseInt(approvalMatch[1], 10);
        const body = await readJsonBody(req);
        return json(
          store.decideApproval(
            approvalId,
            body as Parameters<PanikStore["decideApproval"]>[1],
          ),
        );
      }

      if (method === "POST" && path === "/webhooks/uptime-kuma") {
        const body = await readJsonBody(req);
        const result = handleUptimeKumaWebhook(store, body);
        maybeNotifyWebhook(config, result);
        return json(result, result.action === "filed" ? 201 : 200);
      }

      if (method === "POST" && path === "/webhooks/beszel") {
        const body = await readJsonBody(req);
        const result = handleBeszelWebhook(store, body);
        maybeNotifyWebhook(config, result);
        return json(result, result.action === "filed" ? 201 : 200);
      }

      if (method === "POST" && path === "/webhooks/watchtower") {
        const body = await readJsonBody(req);
        const result = handleWatchtowerWebhook(store, body);
        maybeNotifyWebhook(config, result);
        return json(result, result.action === "filed" ? 201 : 200);
      }

      if (method === "POST" && path === "/webhooks/generic") {
        const body = await readJsonBody(req);
        const result = handleGenericWebhook(store, body);
        maybeNotifyWebhook(config, result);
        return json(result, result.action === "filed" ? 201 : 200);
      }

      return json({ error: "NOT_FOUND", message: `No route for ${method} ${path}` }, 404);
    } catch (err) {
      if (err instanceof PanikError) {
        return json({ error: err.code, message: err.message }, err.statusCode);
      }
      if (err && typeof err === "object" && "issues" in err) {
        return json({ error: "VALIDATION_ERROR", details: err }, 400);
      }
      console.error("[panik] unhandled error:", err);
      return json(
        { error: "INTERNAL_ERROR", message: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  };
}

if (import.meta.main) {
  const config = loadConfig();
  const store = new PanikStore(config.dbPath, {
    defaultLeaseMinutes: config.defaultLeaseMinutes,
  });
  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: createApp({ store, config }),
  });
  console.log(`panik listening on http://${config.host}:${server.port} (db: ${config.dbPath})`);
}
