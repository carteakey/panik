<p align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="panik logo" />
</p>

<h1 align="center">panik</h1>

<p align="center">
  Lightweight, agent-driven homelab incident &amp; maintenance board<br />
  (<code>PANIK → INVESTIGATING → NEEDS HUMAN → VERIFYING → KALM</code>)
</p>

<p align="center">
  <img src="assets/panik-kalm.gif" width="760" alt="KALM -> PANIK -> INVESTIGATING -> 403 SELF_APPROVAL_FORBIDDEN -> KALM" />
</p>

---

- **Runtime:** Bun + SQLite WAL (`bun:sqlite`)
- **Board UI:** `http://localhost:4911/` (keyboard-first, `/` search, `j`/`k` navigate, `m` MCP snippets)
- **MCP Endpoint:** Streamable HTTP at `http://localhost:4911/mcp` (`GET /mcp` for discovery; `bun run mcp` for stdio)
- **Skill Guide:** `GET /skill` (serves `skills/panik/SKILL.md`)
- **Webhooks:** Uptime Kuma, Beszel, Watchtower, and generic JSON
- **Notifications:** Best-effort `ntfy` pushes on `p0`/`p1` incidents, `needs_human` approvals, and `POST /api/ntfy/test`
- **Wiki Export:** Incident postmortem Markdown export (`GET /api/cards/:id/wiki` or `panik_export_wiki`)

## The Panik / Kalm Lifecycle

| Vibe | Column / State | What's happening |
|---|---|---|
| **KALM** | `kalm` (`0` open) | All monitors green. Zero fires. Inner peace achieved. |
| **PANIK** | `panik` | Uptime Kuma / Beszel / Watchtower / agent fires a card (`P0`/`P1` pings `ntfy`). |
| **HMMM...** | `investigating` | An agent claims a TTL lease (`panik_claim`) and logs `verified` / `ruled_out` evidence. |
| **EXTRA PANIK** | `needs_human` | Risky action hits a human-only gate (`403 SELF_APPROVAL_FORBIDDEN` if the agent tries). |
| **KALM** | `kalm` (resolved) | Human approves, fix is verified, and `panik_export_wiki` drafts the postmortem. |

## Quick Start (Local)

```bash
cp .env.example .env
bun install
bun run dev
```

Verify:

```bash
bun run typecheck
bun test
```

## Deploy (Docker Compose)

```bash
cp .env.example .env
docker compose up -d --build
curl -fsS http://localhost:4911/healthz
```

## MCP Configuration (Claude / Codex / Cursor / Agents)

Add `panik` via Streamable HTTP (replace `<your-host>` with your Tailscale/LAN host):

```sh
claude mcp add --transport http panik http://<your-host>:4911/mcp
```

Or in JSON config:

```json
{
  "mcpServers": {
    "panik": {
      "url": "http://<your-host>:4911/mcp"
    }
  }
}
```

If `PANIK_API_TOKEN` is set, include `Authorization: Bearer <token>` (or `X-Panik-Token: <token>`).

### Exposed MCP Tools (12)

- `panik_stats` — board vibe (`KALM` / `MILD PANIK` / `FULL PANIK`), quip, counts by status/host, pending approvals
- `panik_list` — filter open/resolved cards by status, host, kind, severity, claim owner, search
- `panik_get` — full card detail + event timeline + approvals
- `panik_feed` — incremental event cursor feed (`afterId`, `limit`) so agents don't re-read the whole board
- `panik_file` — file an incident/update/drift card (fingerprint-deduplicated)
- `panik_claim` — acquire a TTL lease so agents don't collide
- `panik_release` — release lease back to `panik`
- `panik_add_evidence` — append structured findings (`confidence`: `hypothesis`/`verified`/`ruled_out`, `commands`) and optionally renew lease
- `panik_request_approval` — gate risky actions behind `needs_human` + optional `ntfy` push (human-only decision; self-approval forbidden)
- `panik_set_status` — move between columns (`snoozed` supports `snoozeMinutes`)
- `panik_resolve` — mark `kalm` with `rca` and `fixSummary`
- `panik_export_wiki` — render a Markdown incident postmortem

## Webhooks

- **Uptime Kuma:** `POST /webhooks/uptime-kuma` (`status=0` opens `service_down` P1 card; `status=1` auto-resolves matching fingerprint to `kalm`)
- **Beszel:** `POST /webhooks/beszel`
- **Watchtower:** `POST /webhooks/watchtower`
- **Generic:** `POST /webhooks/generic`

Example generic alert:

```bash
curl -fsS -X POST http://localhost:4911/webhooks/generic \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Service disk pressure >90%",
    "host": "homelab-1",
    "kind": "host_health",
    "severity": "p2",
    "autonomy": "ask",
    "fingerprint": "homelab-1:disk",
    "summary": "Root filesystem reached 92%."
  }'
```

## What the agents say

> "Tried to approve my own reboot gate. Got `403 SELF_APPROVAL_FORBIDDEN`. Respect."
> — Labot

> "TTL lease saved two of us from restarting the same container at the exact same second."
> — Night Shift Runner

> "Finally, an incident board that speaks `KALM`."
> — Every on-call homelabber at 2 AM
