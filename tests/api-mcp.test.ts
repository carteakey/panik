import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import { PanikStore } from "../src/db.ts";
import { createApp } from "../src/server.ts";

let server: ReturnType<typeof Bun.serve>;
let store: PanikStore;
let baseUrl: string;

async function mcpCall(method: string, params?: Record<string, unknown>, id = 1) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: params ?? {},
    }),
  });
  expect(res.status).toBe(200);
  const contentType = res.headers.get("content-type") ?? "";
  const raw = await res.text();
  if (contentType.includes("application/json")) {
    return JSON.parse(raw);
  }
  const dataLine = raw
    .split("\n")
    .find((line) => line.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice(5).trim());
}

beforeAll(() => {
  store = new PanikStore(":memory:");
  const config = loadConfig({ PORT: "0", DB_PATH: ":memory:" });
  server = Bun.serve({
    port: 0,
    fetch: createApp({ store, config }),
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
  store.close();
});

describe("HTTP API & Streamable MCP", () => {
  test("serves healthz, UI, REST workflow, and webhooks", async () => {
    const healthRes = await fetch(`${baseUrl}/healthz`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; vibe: string; quip: string };
    expect(health.ok).toBe(true);
    expect(health.vibe).toBe("KALM");
    expect(health.quip).toContain("Zero fires");

    const uiRes = await fetch(`${baseUrl}/`);
    expect(uiRes.status).toBe(200);
    expect(await uiRes.text()).toContain("<title>KALM — panik</title>");

    const svgRes = await fetch(`${baseUrl}/favicon.svg`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(await svgRes.text()).toContain("<svg");

    const skillRes = await fetch(`${baseUrl}/skill`);
    expect(skillRes.status).toBe(200);
    expect(await skillRes.text()).toContain("panik Agent Loop");

    const discoRes = await fetch(`${baseUrl}/mcp`);
    expect(discoRes.status).toBe(200);
    const disco = (await discoRes.json()) as { name: string; tools: string[] };
    expect(disco.name).toBe("panik");
    expect(disco.tools.length).toBe(12);

    const fileRes = await fetch(`${baseUrl}/api/cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "fx505 docker socket proxy timeout",
        host: "fx505",
        kind: "service_down",
        severity: "p1",
        summary: "Timed out on :2375",
      }),
    });
    expect(fileRes.status).toBe(201);
    const { card } = (await fileRes.json()) as { card: { id: string } };

    const appRes = await fetch(`${baseUrl}/api/cards/${card.id}/approvals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestedBy: "labot",
        action: "Restart docker-socket-proxy",
        plan: "docker compose restart docker-socket-proxy",
        risk: "low",
      }),
    });
    expect(appRes.status).toBe(201);
    const { approval } = (await appRes.json()) as { approval: { id: number } };

    const decRes = await fetch(`${baseUrl}/api/approvals/${approval.id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "approved", decidedBy: "operator" }),
    });
    expect(decRes.status).toBe(200);

    const ntfyTestRes = await fetch(`${baseUrl}/api/ntfy/test`, { method: "POST" });
    expect(ntfyTestRes.status).toBe(200);
    const ntfyTestJson = (await ntfyTestRes.json()) as { ok: boolean; configured: boolean };
    expect(ntfyTestJson.ok).toBe(false);
    expect(ntfyTestJson.configured).toBe(false);

    const feedRes = await fetch(`${baseUrl}/api/events?after=0&limit=10`);
    expect(feedRes.status).toBe(200);
    const feedJson = (await feedRes.json()) as { events: unknown[]; last_event_id: number };
    expect(feedJson.events.length).toBeGreaterThanOrEqual(3);
    expect(feedJson.last_event_id).toBeGreaterThanOrEqual(3);

    const wikiRes = await fetch(`${baseUrl}/api/cards/${card.id}/wiki`);
    expect(wikiRes.status).toBe(200);
    const wiki = (await wikiRes.json()) as { markdown: string };
    expect(wiki.markdown).toContain(card.id);
  });

  test("exposes all 11 panik_* tools over Streamable HTTP /mcp", async () => {
    const init = await mcpCall("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "panik-test", version: "1.0.0" },
    });
    expect(init.result.serverInfo.name).toBe("panik");

    const listed = await mcpCall("tools/list", {}, 2);
    const toolNames = (listed.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toContain("panik_stats");
    expect(toolNames).toContain("panik_feed");
    expect(toolNames).toContain("panik_list");
    expect(toolNames).toContain("panik_get");
    expect(toolNames).toContain("panik_file");
    expect(toolNames).toContain("panik_claim");
    expect(toolNames).toContain("panik_release");
    expect(toolNames).toContain("panik_add_evidence");
    expect(toolNames).toContain("panik_request_approval");
    expect(toolNames).toContain("panik_set_status");
    expect(toolNames).toContain("panik_resolve");
    expect(toolNames).toContain("panik_export_wiki");
    expect(toolNames.length).toBe(12);

    const filed = await mcpCall(
      "tools/call",
      {
        name: "panik_file",
        arguments: {
          title: "MCP-filed test incident",
          host: "yeti",
          severity: "p2",
          source: "labot",
        },
      },
      3,
    );
    const filedJson = JSON.parse(filed.result.content[0].text) as { card: { id: string } };
    const id = filedJson.card.id;

    const claimed = await mcpCall(
      "tools/call",
      { name: "panik_claim", arguments: { id, agent: "labot" } },
      4,
    );
    expect(JSON.parse(claimed.result.content[0].text).card.claimed_by).toBe("labot");

    const ev = await mcpCall(
      "tools/call",
      {
        name: "panik_add_evidence",
        arguments: {
          id,
          actor: "labot",
          body: "Checked journalctl",
          confidence: "verified",
          commands: ["journalctl -n 20"],
        },
      },
      5,
    );
    expect(JSON.parse(ev.result.content[0].text).events.length).toBeGreaterThanOrEqual(3);

    const feed = await mcpCall(
      "tools/call",
      { name: "panik_feed", arguments: { afterId: 0, limit: 20 } },
      6,
    );
    expect(JSON.parse(feed.result.content[0].text).events.length).toBeGreaterThanOrEqual(3);

    const resolved = await mcpCall(
      "tools/call",
      {
        name: "panik_resolve",
        arguments: { id, actor: "labot", rca: "Transient blip", fixSummary: "Verified healthy" },
      },
      7,
    );
    expect(JSON.parse(resolved.result.content[0].text).card.status).toBe("kalm");
  });
});
