import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PanikConfig } from "./config.ts";
import { PanikError, type PanikStore } from "./db.ts";
import { notifyPanik } from "./ntfy.ts";
import {
  ApprovalRiskSchema,
  AutonomyTierSchema,
  CardKindSchema,
  CardSeveritySchema,
  CardStatusSchema,
  EvidenceConfidenceSchema,
} from "./types.ts";
import { renderWikiIncident } from "./wiki-export.ts";

function jsonContent(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errorContent(err: unknown) {
  const message =
    err instanceof PanikError
      ? `${err.code}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

export function createPanikMcpServer(store: PanikStore, config: PanikConfig): McpServer {
  const server = new McpServer({
    name: "panik",
    version: "0.1.0",
  });

  server.registerTool(
    "panik_stats",
    {
      description:
        "Get overall Panik board health: current vibe (KALM / MILD PANIK / FULL PANIK), counts by status and host, and pending human approvals.",
      inputSchema: {},
    },
    async () => {
      try {
        const stats = store.getStats();
        return jsonContent({
          ...stats,
          next:
            stats.total_open > 0
              ? "Call panik_list to inspect open cards, or panik_feed(afterId) for recent activity."
              : "All clear (KALM). Nothing to triage.",
        });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_feed",
    {
      description:
        "Poll incremental chronological events across all cards after a cursor ID (returns last_event_id for your next poll).",
      inputSchema: {
        afterId: z.number().int().min(0).optional().describe("Return events with id > afterId (default 0)"),
        limit: z.number().int().min(1).max(200).optional().describe("Max events to return (default 50)"),
      },
    },
    async ({ afterId, limit }) => {
      try {
        return jsonContent(store.listEvents({ afterId, limit }));
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_list",
    {
      description:
        "List incident and maintenance cards on the Panik board. By default hides resolved ('kalm') cards unless includeKalm=true or status='kalm'.",
      inputSchema: {
        status: CardStatusSchema.optional().describe("Filter by column status"),
        host: z.string().optional().describe("Filter by host (e.g. fx505, yeti, rpi, m1, m2)"),
        kind: CardKindSchema.optional().describe("Filter by card kind"),
        severity: CardSeveritySchema.optional().describe("Filter by severity (p0..p3)"),
        claimedBy: z.string().optional().describe("Filter by agent holding the claim lease"),
        search: z.string().optional().describe("Case-insensitive text search across ID, title, summary, service"),
        includeKalm: z.boolean().optional().describe("Include resolved ('kalm') cards"),
        limit: z.number().int().min(1).max(200).optional().describe("Max cards to return (default 100)"),
      },
    },
    async (args) => {
      try {
        const cards = store.listCards(args);
        return jsonContent({ count: cards.length, cards });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_get",
    {
      description:
        "Get full details for a single Panik card including its chronological event timeline and approval requests.",
      inputSchema: {
        id: z.string().describe("Card ID (e.g. PNK-0001)"),
      },
    },
    async ({ id }) => {
      try {
        const detail = store.getCard(id);
        if (!detail) {
          return errorContent(new PanikError("NOT_FOUND", `Card ${id} not found`, 404));
        }
        return jsonContent(detail);
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_file",
    {
      description:
        "File a new incident, maintenance, update, or drift card on the Panik board (deduplicates if an active card with the same fingerprint exists).",
      inputSchema: {
        title: z.string().min(1).describe("Short actionable title"),
        summary: z.string().optional().describe("Details, symptoms, logs, or reproduction context"),
        kind: CardKindSchema.optional().describe("Card category (default: manual)"),
        severity: CardSeveritySchema.optional().describe("p0..p3 (default: p2)"),
        host: z.string().optional().describe("Affected host (e.g. fx505, yeti, rpi, m1, m2, fleet)"),
        service: z.string().optional().describe("Affected service or systemd unit"),
        source: z.string().optional().describe("Reporter identifier (default: agent)"),
        fingerprint: z.string().optional().describe("Optional dedup key for recurring signals"),
        autonomy: AutonomyTierSchema.optional().describe("auto | ask | observe (default: ask)"),
        tags: z.array(z.string()).optional().describe("Optional tags"),
      },
    },
    async (args) => {
      try {
        const result = store.fileCard({
          ...args,
          source: args.source ?? "agent",
          actor: args.source ?? "agent",
        });
        if (!result.deduplicated && (result.card.severity === "p0" || result.card.severity === "p1")) {
          void notifyPanik(config, {
            title: `[PANIK ${result.card.severity.toUpperCase()}] ${result.card.title}`,
            message: `${result.card.id} on ${result.card.host}: ${result.card.summary || result.card.title}`,
            priority: result.card.severity === "p0" ? "urgent" : "high",
            tags: ["rotating_light", result.card.host],
            clickUrl: `${config.publicUrl}/#${result.card.id}`,
          });
        }
        return jsonContent({
          ...result,
          next: `Call panik_claim(id="${result.card.id}", agent="<your-name>") before investigating.`,
        });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_claim",
    {
      description:
        "Claim an open card with a TTL lease before working on it so multiple agents (Labot, Orcherd, Claude, Agy) do not collide.",
      inputSchema: {
        id: z.string().describe("Card ID (e.g. PNK-0001)"),
        agent: z.string().min(1).describe("Agent name claiming the card (e.g. labot, orcherd, agy)"),
        ttlMinutes: z.number().int().min(1).max(1440).optional().describe("Lease duration in minutes (default 30)"),
        force: z.boolean().optional().describe("Override another agent's active lease"),
      },
    },
    async ({ id, agent, ttlMinutes, force }) => {
      try {
        const card = store.claimCard(id, { agent, ttlMinutes, force });
        return jsonContent({
          card,
          next: `Investigate and log findings with panik_add_evidence(id="${card.id}", actor="${agent}", ...).`,
        });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_release",
    {
      description: "Release an active claim lease and return the card back to 'panik'.",
      inputSchema: {
        id: z.string().describe("Card ID"),
        actor: z.string().min(1).describe("Agent or human releasing the claim"),
        note: z.string().optional().describe("Optional handoff note"),
      },
    },
    async ({ id, actor, note }) => {
      try {
        const card = store.releaseCard(id, { actor, note });
        return jsonContent({ card });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_add_evidence",
    {
      description:
        "Append structured diagnostic findings, command output, or progress notes to an open card's timeline (optionally renewing your lease).",
      inputSchema: {
        id: z.string().describe("Card ID"),
        actor: z.string().min(1).describe("Agent or human recording evidence"),
        body: z.string().min(1).describe("Findings, command output summary, or diagnostic note"),
        confidence: EvidenceConfidenceSchema.optional().describe("hypothesis | verified | ruled_out"),
        commands: z.array(z.string()).optional().describe("Exact commands run to verify or rule out"),
        data: z.record(z.string(), z.unknown()).optional().describe("Optional structured metadata"),
        renewLeaseMinutes: z.number().int().min(1).max(1440).optional().describe("Extend claim lease if held by actor"),
      },
    },
    async ({ id, actor, body, confidence, commands, data, renewLeaseMinutes }) => {
      try {
        const detail = store.addEvidence(id, {
          actor,
          body,
          confidence,
          commands,
          data,
          renewLeaseMinutes,
        });
        return jsonContent(detail);
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_request_approval",
    {
      description:
        "Move a card to 'needs_human' and create an approval gate before performing a risky or irreversible fix (reboots, kernel/GPU changes, deletions).",
      inputSchema: {
        id: z.string().describe("Card ID"),
        requestedBy: z.string().min(1).describe("Agent requesting approval"),
        action: z.string().min(1).describe("Short name of the proposed action"),
        plan: z.string().min(1).describe("Exact commands, rollback plan, and impact"),
        risk: ApprovalRiskSchema.optional().describe("low | medium | high (default: medium)"),
      },
    },
    async ({ id, requestedBy, action, plan, risk }) => {
      try {
        const result = store.requestApproval(id, { requestedBy, action, plan, risk });
        void notifyPanik(config, {
          title: `[PANIK Approval Needed] ${result.card.id}: ${action}`,
          message: `${requestedBy} requests approval (${result.approval.risk}) on ${result.card.host}:\n${plan}`,
          priority: result.approval.risk === "high" ? "urgent" : "high",
          tags: ["warning", "raising_hand"],
          clickUrl: `${config.publicUrl}/#${result.card.id}`,
        });
        return jsonContent({
          ...result,
          next: "Wait for human approval in the Panik UI before executing the gated action.",
        });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_set_status",
    {
      description:
        "Move a card to another status column (panik, investigating, needs_human, verifying, snoozed, kalm).",
      inputSchema: {
        id: z.string().describe("Card ID"),
        status: CardStatusSchema.describe("Target status"),
        actor: z.string().min(1).describe("Agent or human changing status"),
        note: z.string().optional().describe("Optional reason"),
        snoozeMinutes: z.number().int().min(1).max(43200).optional().describe("When status='snoozed', minutes until wakeup (default 60)"),
      },
    },
    async ({ id, status, actor, note, snoozeMinutes }) => {
      try {
        const card = store.setStatus(id, { status, actor, note, snoozeMinutes });
        return jsonContent({ card });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_resolve",
    {
      description:
        "Mark a card 'kalm' (resolved) after verifying the fix, recording root cause analysis and fix summary.",
      inputSchema: {
        id: z.string().describe("Card ID"),
        actor: z.string().min(1).describe("Agent or human resolving the card"),
        rca: z.string().optional().describe("Root cause analysis summary"),
        fixSummary: z.string().min(1).describe("What was changed and how recovery was verified"),
        note: z.string().optional().describe("Optional extra note"),
      },
    },
    async ({ id, actor, rca, fixSummary, note }) => {
      try {
        const card = store.resolveCard(id, { actor, rca, fixSummary, note });
        return jsonContent({
          card,
          next: `Optionally call panik_export_wiki(id="${card.id}") to generate a homelabbr postmortem.`,
        });
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  server.registerTool(
    "panik_export_wiki",
    {
      description:
        "Render a card and its full timeline/approvals into a homelabbr/wiki/incidents/<slug>.md postmortem Markdown document.",
      inputSchema: {
        id: z.string().describe("Card ID"),
      },
    },
    async ({ id }) => {
      try {
        const detail = store.getCard(id);
        if (!detail) {
          return errorContent(new PanikError("NOT_FOUND", `Card ${id} not found`, 404));
        }
        return jsonContent(renderWikiIncident(detail));
      } catch (err) {
        return errorContent(err);
      }
    },
  );

  return server;
}
