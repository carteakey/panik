import type { CardDetail } from "./types.ts";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function escapePipe(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function renderWikiIncident(
  detail: CardDetail,
  hostAliases: Record<string, string> = {},
): {
  filename: string;
  markdown: string;
} {
  const { card, events, approvals } = detail;
  const dateStr = card.created_at.slice(0, 10);
  const statusStr = card.status === "kalm" ? "resolved" : "open";
  const rawHost = card.host.toLowerCase();
  const hostSlug = (hostAliases[rawHost] ?? hostAliases[card.host] ?? rawHost).toLowerCase();
  const titleSlug = slugify(card.title) || card.id.toLowerCase();
  const filename =
    titleSlug === hostSlug || titleSlug.startsWith(`${hostSlug}-`)
      ? `${titleSlug}.md`
      : `${hostSlug}-${titleSlug}.md`;

  const timelineRows = events
    .map((ev) => {
      const ts = ev.created_at.replace("T", " ").slice(0, 19) + "Z";
      const confidence =
        typeof ev.data?.confidence === "string" ? ` [${ev.data.confidence}]` : "";
      const cmds =
        Array.isArray(ev.data?.commands) && ev.data.commands.length > 0
          ? ` (cmds: ${ev.data.commands.map((c) => `\`${escapePipe(String(c))}\``).join(", ")})`
          : "";
      return `| ${ts} | \`${escapePipe(ev.actor)}\` (${ev.event_type}${confidence}) | ${escapePipe(ev.body)}${cmds} |`;
    })
    .join("\n");

  const approvalSection =
    approvals.length > 0
      ? `\n### Approvals\n\n${approvals
          .map(
            (a) =>
              `- **#${a.id} (${a.state}, risk: ${a.risk})** \`${a.action}\` — ${a.plan}${a.decided_by ? ` *(decided by ${a.decided_by}${a.decision_note ? `: ${a.decision_note}` : ""})*` : ""}`,
          )
          .join("\n")}\n`
      : "";

  const markdown = `---
title: ${card.title}
type: incident
date: ${dateStr}
status: ${statusStr}
machines: [${hostSlug}]
panik_id: ${card.id}
---

# ${card.title}

**TL;DR:** ${card.summary || `Tracked via Panik (${card.id}) on ${card.host}${card.service ? ` (${card.service})` : ""}.`}

- **Panik ID:** \`${card.id}\`
- **Severity / Kind:** \`${card.severity.toUpperCase()}\` / \`${card.kind}\`
- **Source:** \`${card.source}\`

## Summary & Timeline

| Time (UTC) | Actor / Event | Details |
|---|---|---|
${timelineRows || `| ${card.created_at} | \`${card.source}\` (created) | ${escapePipe(card.title)} |`}
${approvalSection}
## Root Cause Analysis

${card.rca || "_Pending RCA._"}

## Fix & Automation

${card.fix_summary || "_No fix recorded yet._"}

## Hardening & Prevention

- Review whether monitoring/runbook checks should be promoted to \`auto\` or kept at \`${card.autonomy}\`.

Related: [[machines/${hostSlug}]], [[incidents]].
`;

  return { filename, markdown };
}
