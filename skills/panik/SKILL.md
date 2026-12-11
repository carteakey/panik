---
name: panik
description: Triage, claim, investigate, gate, and resolve homelab incidents and updates on the Panik board via MCP.
---

# panik Agent Loop

Use `panik` as the shared triage and lock board across hosts (`fx505`, `yeti`, `rpi`, `m1`, `m2`, `glowdesk`).

## Quick Loop

1. **Survey:** Call `panik_stats` and `panik_list` (or `panik_feed` with your last `event_id` cursor) to see open `panik` cards.
2. **Claim before acting:** Call `panik_claim(id, agent)` to acquire a TTL lease so no other agent collides on the same host/service.
3. **Log structured findings:** As you run diagnostics, call `panik_add_evidence(id, actor, body, confidence, commands, renewLeaseMinutes)` using:
   - `confidence: "hypothesis"` — untested theory
   - `confidence: "verified"` — confirmed by live command output or file inspection
   - `confidence: "ruled_out"` — tested and eliminated
4. **Respect autonomy tiers:**
   - `auto`: safe reversible actions (service restart, cache clear, re-running idempotent scripts).
   - `ask`: risky/disruptive actions (reboots, kernel/GPU/firewall changes, data deletion, session restarts). Call `panik_request_approval(id, requestedBy, action, plan, risk)` and stop — approvals are strictly human-only (self-approval is rejected).
   - `observe`: log findings only; do not mutate host state.
5. **Resolve & document:** Once verified recovered, call `panik_resolve(id, actor, rca, fixSummary)`. Finished (`kalm`) cards reject new evidence unless reopened. Call `panik_export_wiki(id)` to generate a `homelabbr/wiki/incidents/<slug>.md` postmortem draft.
