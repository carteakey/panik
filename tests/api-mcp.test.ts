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

  test("enforces PANIK_HUMAN_TOKEN on /api/approvals/:id/decide and applies WIKI_HOST_ALIASES", async () => {
    const gatedStore = new PanikStore(":memory:");
    const gatedConfig = loadConfig({
      PORT: "0",
      DB_PATH: ":memory:",
      PANIK_HUMAN_TOKEN: "human-only-secret",
      WIKI_HOST_ALIASES: "yeti=kpc,pi=rpi",
    });
    const gatedServer = Bun.serve({
      port: 0,
      fetch: createApp({ store: gatedStore, config: gatedConfig }),
    });
    const gatedUrl = `http://127.0.0.1:${gatedServer.port}`;

    try {
      const { card } = gatedStore.fileCard({
        title: "CUDA driver mismatch",
        host: "yeti",
        kind: "hardware_os",
        severity: "p2",
      });
      const { approval } = gatedStore.requestApproval(card.id, {
        requestedBy: "labot",
        action: "Reboot host",
        plan: "sudo reboot",
        risk: "high",
      });

      // Missing X-Panik-Human-Token -> 403 HUMAN_TOKEN_REQUIRED
      const missingRes = await fetch(`${gatedUrl}/api/approvals/${approval.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: "approved", decidedBy: "operator" }),
      });
      expect(missingRes.status).toBe(403);
      const missingJson = (await missingRes.json()) as { error: string; message: string };
      expect(missingJson.error).toBe("HUMAN_TOKEN_REQUIRED");

      // Wrong X-Panik-Human-Token -> 403 HUMAN_TOKEN_REQUIRED
      const wrongRes = await fetch(`${gatedUrl}/api/approvals/${approval.id}/decide`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Panik-Human-Token": "wrong-token",
        },
        body: JSON.stringify({ state: "approved", decidedBy: "operator" }),
      });
      expect(wrongRes.status).toBe(403);
      expect(((await wrongRes.json()) as { error: string }).error).toBe("HUMAN_TOKEN_REQUIRED");

      // Correct X-Panik-Human-Token -> 200
      const okRes = await fetch(`${gatedUrl}/api/approvals/${approval.id}/decide`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Panik-Human-Token": "human-only-secret",
        },
        body: JSON.stringify({ state: "approved", decidedBy: "operator", note: "Approved" }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { approval: { state: string } };
      expect(okJson.approval.state).toBe("approved");

      // HTTP GET /api/cards/:id/wiki applies WIKI_HOST_ALIASES
      const wikiRes = await fetch(`${gatedUrl}/api/cards/${card.id}/wiki`);
      expect(wikiRes.status).toBe(200);
      const wikiJson = (await wikiRes.json()) as { filename: string; markdown: string };
      expect(wikiJson.filename).toBe("kpc-cuda-driver-mismatch.md");
      expect(wikiJson.markdown).toContain("machines: [kpc]");
      expect(wikiJson.markdown).toContain("Related: [[machines/kpc]], [[incidents]].");

      // MCP panik_export_wiki also applies WIKI_HOST_ALIASES
      const mcpWikiRes = await fetch(`${gatedUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: { name: "panik_export_wiki", arguments: { id: card.id } },
        }),
      });
      expect(mcpWikiRes.status).toBe(200);
      const mcpWikiText = await mcpWikiRes.text();
      const dataLine = mcpWikiText.split("\n").find((l) => l.startsWith("data:"));
      const mcpWikiRpc = JSON.parse(dataLine!.slice(5).trim());
      const mcpWikiPayload = JSON.parse(mcpWikiRpc.result.content[0].text) as {
        filename: string;
        markdown: string;
      };
      expect(mcpWikiPayload.filename).toBe("kpc-cuda-driver-mismatch.md");
      expect(mcpWikiPayload.markdown).toContain("machines: [kpc]");
    } finally {
      gatedServer.stop(true);
      gatedStore.close();
    }
  });

  test("throttles flapping p0/p1 ntfy alerts without throttling approvals or /api/ntfy/test", async () => {
    const receivedPushes: Array<{ title: string | null; body: string }> = [];
    const ntfyMock = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedPushes.push({
          title: req.headers.get("title"),
          body: await req.text(),
        });
        return new Response("ok", { status: 200 });
      },
    });

    let clock = Date.parse("2026-12-11T18:00:00.000Z");
    const flapStore = new PanikStore(":memory:", { now: () => new Date(clock) });
    const flapConfig = loadConfig({
      PORT: "0",
      DB_PATH: ":memory:",
      NTFY_URL: `http://127.0.0.1:${ntfyMock.port}`,
      NTFY_TOPIC: "test-alerts",
      NTFY_FLAP_COOLDOWN_MINUTES: "15",
    });
    const flapServer = Bun.serve({
      port: 0,
      fetch: createApp({ store: flapStore, config: flapConfig }),
    });
    const flapUrl = `http://127.0.0.1:${flapServer.port}`;

    try {
      // 1. First P1 Beszel alert -> sends ntfy push
      const res1 = await fetch(`${flapUrl}/webhooks/beszel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "fx505 CPU critical",
          message: "CPU at 99% (critical)",
        }),
      });
      expect(res1.status).toBe(201);
      await Bun.sleep(30);
      expect(receivedPushes.length).toBe(1);

      // Resolve via recovery webhook
      const resRec = await fetch(`${flapUrl}/webhooks/beszel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "fx505 CPU back to normal",
          message: "CPU is 12%",
        }),
      });
      expect(resRec.status).toBe(200);

      // 2. Re-fire same fingerprint 5 minutes later via POST /api/cards -> suppressed!
      clock += 5 * 60_000;
      const res2 = await fetch(`${flapUrl}/api/cards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "fx505 CPU critical again",
          host: "fx505",
          severity: "p1",
          fingerprint: "beszel:fx505:cpu",
        }),
      });
      expect(res2.status).toBe(201);
      const { card: card2 } = (await res2.json()) as { card: { id: string } };
      await Bun.sleep(30);
      expect(receivedPushes.length).toBe(1);

      // 3. Approval request and /api/ntfy/test are NEVER throttled
      const appRes = await fetch(`${flapUrl}/api/cards/${card2.id}/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedBy: "labot",
          action: "Restart service",
          plan: "systemctl restart foo",
          risk: "high",
        }),
      });
      expect(appRes.status).toBe(201);
      await Bun.sleep(30);
      expect(receivedPushes.length).toBe(2);
      expect(receivedPushes[1]?.title).toContain("Approval Needed");

      const testRes = await fetch(`${flapUrl}/api/ntfy/test`, { method: "POST" });
      expect(testRes.status).toBe(200);
      expect(receivedPushes.length).toBe(3);
      expect(receivedPushes[2]?.title).toBe("[panik] ntfy test");

      // Resolve card2, advance past 15m cooldown (total 16m since first push)
      flapStore.resolveCard(card2.id, { actor: "operator", fixSummary: "Done" });
      clock += 11 * 60_000;

      // 4. Re-file via MCP panik_file after cooldown expiry -> sends ntfy push!
      const mcpFileRes = await fetch(`${flapUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 101,
          method: "tools/call",
          params: {
            name: "panik_file",
            arguments: {
              title: "fx505 CPU critical after cooldown",
              host: "fx505",
              severity: "p1",
              fingerprint: "beszel:fx505:cpu",
            },
          },
        }),
      });
      expect(mcpFileRes.status).toBe(200);
      await Bun.sleep(30);
      expect(receivedPushes.length).toBe(4);
      expect(receivedPushes[3]?.title).toContain("fx505 CPU critical after cooldown");
    } finally {
      flapServer.stop(true);
      ntfyMock.stop(true);
      flapStore.close();
    }
  });
});
