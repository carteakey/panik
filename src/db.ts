import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  AddEvidenceInputSchema,
  type Approval,
  type BoardStats,
  type BoardVibe,
  type Card,
  type CardDetail,
  type CardEvent,
  CARD_STATUSES,
  type CardSeverity,
  type CardStatus,
  ClaimCardInputSchema,
  DecideApprovalInputSchema,
  type EventKind,
  type FeedEvent,
  FileCardInputSchema,
  type FileCardInput,
  ListCardsFilterSchema,
  type ListCardsFilter,
  ReleaseCardInputSchema,
  RequestApprovalInputSchema,
  ResolveCardInputSchema,
  SEVERITY_RANK,
  SetStatusInputSchema,
  UpdateCardInputSchema,
} from "./types.ts";

export class PanikError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "PanikError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface CardRow {
  id: string;
  title: string;
  summary: string;
  kind: Card["kind"];
  severity: Card["severity"];
  status: Card["status"];
  host: string;
  service: string | null;
  source: string;
  fingerprint: string | null;
  autonomy: Card["autonomy"];
  claimed_by: string | null;
  lease_expires_at: string | null;
  snoozed_until: string | null;
  rca: string | null;
  fix_summary: string | null;
  tags_json: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface EventRow {
  id: number;
  card_id: string;
  actor: string;
  event_type: EventKind;
  body: string;
  data_json: string | null;
  created_at: string;
}

interface ApprovalRow {
  id: number;
  card_id: string;
  requested_by: string;
  action: string;
  plan: string;
  risk: Approval["risk"];
  state: Approval["state"];
  decided_by: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
}

function addMinutesIso(baseIso: string, minutes: number): string {
  return new Date(Date.parse(baseIso) + minutes * 60_000).toISOString();
}

function rowToCard(row: CardRow): Card {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json);
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    kind: row.kind,
    severity: row.severity,
    status: row.status,
    host: row.host,
    service: row.service,
    source: row.source,
    fingerprint: row.fingerprint,
    autonomy: row.autonomy,
    claimed_by: row.claimed_by,
    lease_expires_at: row.lease_expires_at,
    snoozed_until: row.snoozed_until,
    rca: row.rca,
    fix_summary: row.fix_summary,
    tags,
    created_at: row.created_at,
    updated_at: row.updated_at,
    resolved_at: row.resolved_at,
  };
}

function rowToEvent(row: EventRow): CardEvent {
  let data: Record<string, unknown> | null = null;
  if (row.data_json) {
    try {
      data = JSON.parse(row.data_json) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  return {
    id: row.id,
    card_id: row.card_id,
    actor: row.actor,
    event_type: row.event_type,
    body: row.body,
    data,
    created_at: row.created_at,
  };
}

function rowToApproval(row: ApprovalRow): Approval {
  return { ...row };
}

export class PanikStore {
  private readonly db: Database;
  private readonly defaultLeaseMinutes: number;
  private readonly nowFn: () => Date;

  constructor(
    dbPath: string,
    opts?: { defaultLeaseMinutes?: number; now?: () => Date },
  ) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.defaultLeaseMinutes = opts?.defaultLeaseMinutes ?? 30;
    this.nowFn = opts?.now ?? (() => new Date());
    this.initSchema();
  }

  close(): void {
    this.db.close();
  }

  private nowIso(): string {
    return this.nowFn().toISOString();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      INSERT OR IGNORE INTO meta (key, value) VALUES ('next_card_seq', '1');

      CREATE TABLE IF NOT EXISTS cards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        host TEXT NOT NULL,
        service TEXT,
        source TEXT NOT NULL,
        fingerprint TEXT,
        autonomy TEXT NOT NULL DEFAULT 'ask',
        claimed_by TEXT,
        lease_expires_at TEXT,
        snoozed_until TEXT,
        rca TEXT,
        fix_summary TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_cards_status ON cards(status);
      CREATE INDEX IF NOT EXISTS idx_cards_host ON cards(host);
      CREATE INDEX IF NOT EXISTS idx_cards_fingerprint ON cards(fingerprint);

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        actor TEXT NOT NULL,
        event_type TEXT NOT NULL,
        body TEXT NOT NULL,
        data_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_card ON events(card_id, id);

      CREATE TABLE IF NOT EXISTS approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        requested_by TEXT NOT NULL,
        action TEXT NOT NULL,
        plan TEXT NOT NULL,
        risk TEXT NOT NULL DEFAULT 'medium',
        state TEXT NOT NULL DEFAULT 'pending',
        decided_by TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_card_state ON approvals(card_id, state);
    `);
  }

  private insertEvent(
    cardId: string,
    actor: string,
    eventType: EventKind,
    body: string,
    data?: Record<string, unknown> | null,
    createdAt?: string,
  ): void {
    const ts = createdAt ?? this.nowIso();
    this.db
      .query(
        `INSERT INTO events (card_id, actor, event_type, body, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(cardId, actor, eventType, body, data ? JSON.stringify(data) : null, ts);
  }

  private nextCardId(): string {
    const row = this.db
      .query("SELECT value FROM meta WHERE key = 'next_card_seq'")
      .get() as { value: string } | null;
    const seq = row ? Number.parseInt(row.value, 10) : 1;
    this.db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_card_seq', ?)")
      .run(String(seq + 1));
    return `PNK-${String(seq).padStart(4, "0")}`;
  }

  private getCardRowOrThrow(id: string): CardRow {
    const row = this.db.query("SELECT * FROM cards WHERE id = ?").get(id) as CardRow | null;
    if (!row) {
      throw new PanikError("NOT_FOUND", `Card ${id} not found`, 404);
    }
    return row;
  }

  shouldNotifyFingerprint(fingerprint: string | null, cooldownMinutes: number): boolean {
    if (!fingerprint || cooldownMinutes <= 0) return true;
    const row = this.db
      .query("SELECT value FROM meta WHERE key = ?")
      .get(`ntfy_last:${fingerprint}`) as { value: string } | null;
    if (!row) return true;
    const parsed = Number(row.value);
    const lastTs = Number.isFinite(parsed) ? parsed : Date.parse(row.value);
    if (!Number.isFinite(lastTs)) return true;
    return this.nowFn().getTime() - lastTs >= cooldownMinutes * 60_000;
  }

  recordFingerprintNotified(fingerprint: string | null): void {
    if (!fingerprint) return;
    this.db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
      .run(`ntfy_last:${fingerprint}`, String(this.nowFn().getTime()));
  }

  expireStaleLeasesAndSnoozes(): number {
    const now = this.nowIso();
    let changed = 0;

    const tx = this.db.transaction(() => {
      const expiredLeases = this.db
        .query(
          `SELECT id, claimed_by FROM cards
           WHERE status = 'investigating'
             AND lease_expires_at IS NOT NULL
             AND lease_expires_at <= ?`,
        )
        .all(now) as Array<{ id: string; claimed_by: string | null }>;

      for (const item of expiredLeases) {
        this.db
          .query(
            `UPDATE cards
             SET status = 'panik', claimed_by = NULL, lease_expires_at = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, item.id);
        this.insertEvent(
          item.id,
          "panik",
          "released",
          `Claim lease for ${item.claimed_by ?? "unknown"} expired; returned to panik`,
          { previous_agent: item.claimed_by },
          now,
        );
        changed += 1;
      }

      const expiredSnoozes = this.db
        .query(
          `SELECT id FROM cards
           WHERE status = 'snoozed'
             AND snoozed_until IS NOT NULL
             AND snoozed_until <= ?`,
        )
        .all(now) as Array<{ id: string }>;

      for (const item of expiredSnoozes) {
        this.db
          .query(
            `UPDATE cards
             SET status = 'panik', snoozed_until = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, item.id);
        this.insertEvent(
          item.id,
          "panik",
          "status_change",
          "Snooze expired; returned to panik",
          null,
          now,
        );
        changed += 1;
      }
    });

    tx();
    return changed;
  }

  fileCard(rawInput: FileCardInput): { card: Card; deduplicated: boolean } {
    const input = FileCardInputSchema.parse(rawInput);
    const now = this.nowIso();
    const actor = input.actor ?? input.source;

    const tx = this.db.transaction((): { card: Card; deduplicated: boolean } => {
      if (input.fingerprint) {
        const existing = this.db
          .query(
            `SELECT * FROM cards
             WHERE fingerprint = ? AND status != 'kalm'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(input.fingerprint) as CardRow | null;

        if (existing) {
          const nextSeverity: CardSeverity =
            SEVERITY_RANK[input.severity] < SEVERITY_RANK[existing.severity]
              ? input.severity
              : existing.severity;

          const mergedTags = Array.from(
            new Set([
              ...(JSON.parse(existing.tags_json) as string[]),
              ...input.tags,
            ]),
          );

          const nextSummary = input.summary || existing.summary;
          this.db
            .query(
              `UPDATE cards
               SET severity = ?, summary = ?, tags_json = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextSeverity, nextSummary, JSON.stringify(mergedTags), now, existing.id);

          this.insertEvent(
            existing.id,
            actor,
            "webhook_ping",
            input.summary
              ? `Duplicate signal received: ${input.summary}`
              : `Duplicate signal received from ${input.source}`,
            {
              source: input.source,
              severity: input.severity,
              escalated_to: nextSeverity !== existing.severity ? nextSeverity : undefined,
            },
            now,
          );

          const updated = this.getCardRowOrThrow(existing.id);
          return { card: rowToCard(updated), deduplicated: true };
        }
      }

      const id = this.nextCardId();
      this.db
        .query(
          `INSERT INTO cards (
            id, title, summary, kind, severity, status, host, service, source,
            fingerprint, autonomy, claimed_by, lease_expires_at, snoozed_until,
            rca, fix_summary, tags_json, created_at, updated_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, 'panik', ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, NULL)`,
        )
        .run(
          id,
          input.title,
          input.summary,
          input.kind,
          input.severity,
          input.host,
          input.service ?? null,
          input.source,
          input.fingerprint ?? null,
          input.autonomy,
          JSON.stringify(input.tags),
          now,
          now,
        );

      this.insertEvent(
        id,
        actor,
        "created",
        input.summary || `Filed ${input.severity.toUpperCase()} ${input.kind} card`,
        { host: input.host, service: input.service ?? null, source: input.source },
        now,
      );

      return { card: rowToCard(this.getCardRowOrThrow(id)), deduplicated: false };
    });

    this.expireStaleLeasesAndSnoozes();
    return tx();
  }

  listCards(rawFilter: ListCardsFilter = {}): Card[] {
    this.expireStaleLeasesAndSnoozes();
    const filter = ListCardsFilterSchema.parse(rawFilter);

    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filter.status) {
      conditions.push("status = ?");
      params.push(filter.status);
    } else if (!filter.includeKalm) {
      conditions.push("status != 'kalm'");
    }

    if (filter.host) {
      conditions.push("LOWER(host) = LOWER(?)");
      params.push(filter.host);
    }
    if (filter.kind) {
      conditions.push("kind = ?");
      params.push(filter.kind);
    }
    if (filter.severity) {
      conditions.push("severity = ?");
      params.push(filter.severity);
    }
    if (filter.claimedBy) {
      conditions.push("claimed_by = ?");
      params.push(filter.claimedBy);
    }
    if (filter.search) {
      conditions.push(
        "(LOWER(title) LIKE LOWER(?) OR LOWER(summary) LIKE LOWER(?) OR LOWER(id) LIKE LOWER(?) OR LOWER(COALESCE(service, '')) LIKE LOWER(?))",
      );
      const q = `%${filter.search}%`;
      params.push(q, q, q, q);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT * FROM cards
      ${whereClause}
      ORDER BY
        CASE severity WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 WHEN 'p2' THEN 2 ELSE 3 END ASC,
        updated_at DESC
      LIMIT ?
    `;
    params.push(filter.limit);

    const rows = this.db.query(sql).all(...params) as CardRow[];
    return rows.map(rowToCard);
  }

  getCard(id: string): CardDetail | null {
    this.expireStaleLeasesAndSnoozes();
    const row = this.db.query("SELECT * FROM cards WHERE id = ?").get(id) as CardRow | null;
    if (!row) return null;

    const events = (
      this.db
        .query("SELECT * FROM events WHERE card_id = ? ORDER BY id ASC")
        .all(id) as EventRow[]
    ).map(rowToEvent);

    const approvals = (
      this.db
        .query("SELECT * FROM approvals WHERE card_id = ? ORDER BY id ASC")
        .all(id) as ApprovalRow[]
    ).map(rowToApproval);

    return {
      card: rowToCard(row),
      events,
      approvals,
    };
  }

  claimCard(
    id: string,
    rawInput: { agent: string; ttlMinutes?: number; force?: boolean },
  ): Card {
    this.expireStaleLeasesAndSnoozes();
    const input = ClaimCardInputSchema.parse(rawInput);
    const now = this.nowIso();
    const ttl = input.ttlMinutes ?? this.defaultLeaseMinutes;
    const expiresAt = addMinutesIso(now, ttl);

    const tx = this.db.transaction((): Card => {
      const card = this.getCardRowOrThrow(id);
      if (card.status === "kalm") {
        throw new PanikError("CARD_RESOLVED", `Card ${id} is already kalm; reopen it first`, 409);
      }

      if (
        card.claimed_by &&
        card.claimed_by !== input.agent &&
        card.lease_expires_at &&
        card.lease_expires_at > now &&
        !input.force
      ) {
        throw new PanikError(
          "ALREADY_CLAIMED",
          `Card ${id} is claimed by ${card.claimed_by} until ${card.lease_expires_at}`,
          409,
        );
      }

      const nextStatus: CardStatus =
        card.status === "panik" || card.status === "snoozed" ? "investigating" : card.status;

      this.db
        .query(
          `UPDATE cards
           SET claimed_by = ?, lease_expires_at = ?, status = ?, snoozed_until = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(input.agent, expiresAt, nextStatus, now, id);

      this.insertEvent(
        id,
        input.agent,
        "claimed",
        `Claimed by ${input.agent} for ${ttl}m${input.force ? " (forced)" : ""}`,
        { ttl_minutes: ttl, lease_expires_at: expiresAt, force: input.force },
        now,
      );

      return rowToCard(this.getCardRowOrThrow(id));
    });

    return tx();
  }

  releaseCard(id: string, rawInput: { actor: string; note?: string }): Card {
    this.expireStaleLeasesAndSnoozes();
    const input = ReleaseCardInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): Card => {
      const card = this.getCardRowOrThrow(id);
      const nextStatus: CardStatus = card.status === "investigating" ? "panik" : card.status;

      this.db
        .query(
          `UPDATE cards
           SET claimed_by = NULL, lease_expires_at = NULL, status = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextStatus, now, id);

      this.insertEvent(
        id,
        input.actor,
        "released",
        input.note ? `Released: ${input.note}` : "Claim released; returned to panik",
        null,
        now,
      );

      return rowToCard(this.getCardRowOrThrow(id));
    });

    return tx();
  }

  addEvidence(
    id: string,
    rawInput: {
      actor: string;
      body: string;
      confidence?: "hypothesis" | "verified" | "ruled_out";
      commands?: string[];
      data?: Record<string, unknown> | null;
      renewLeaseMinutes?: number;
    },
  ): CardDetail {
    this.expireStaleLeasesAndSnoozes();
    const input = AddEvidenceInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction(() => {
      const card = this.getCardRowOrThrow(id);
      if (card.status === "kalm") {
        throw new PanikError(
          "CARD_RESOLVED",
          `Card ${id} is already kalm; reopen it before adding new evidence`,
          409,
        );
      }
      if (input.renewLeaseMinutes && card.claimed_by === input.actor) {
        const expiresAt = addMinutesIso(now, input.renewLeaseMinutes);
        this.db
          .query("UPDATE cards SET lease_expires_at = ?, updated_at = ? WHERE id = ?")
          .run(expiresAt, now, id);
      } else {
        this.db.query("UPDATE cards SET updated_at = ? WHERE id = ?").run(now, id);
      }
      const mergedData: Record<string, unknown> | null =
        input.confidence || (input.commands && input.commands.length > 0) || input.data
          ? {
              ...(input.data ?? {}),
              ...(input.confidence ? { confidence: input.confidence } : {}),
              ...(input.commands && input.commands.length > 0
                ? { commands: input.commands }
                : {}),
            }
          : null;
      this.insertEvent(id, input.actor, "evidence", input.body, mergedData, now);
    });

    tx();
    return this.getCard(id)!;
  }

  listEvents(opts?: { afterId?: number; limit?: number }): {
    events: FeedEvent[];
    last_event_id: number;
  } {
    this.expireStaleLeasesAndSnoozes();
    const afterId = opts?.afterId ?? 0;
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
    const rows = this.db
      .query(
        `SELECT e.*, c.title AS card_title, c.host AS card_host,
                c.status AS card_status, c.severity AS card_severity
         FROM events e
         JOIN cards c ON c.id = e.card_id
         WHERE e.id > ?
         ORDER BY e.id ASC
         LIMIT ?`,
      )
      .all(afterId, limit) as Array<
      EventRow & {
        card_title: string;
        card_host: string;
        card_status: CardStatus;
        card_severity: CardSeverity;
      }
    >;

    const events: FeedEvent[] = rows.map((row) => ({
      ...rowToEvent(row),
      card_title: row.card_title,
      card_host: row.card_host,
      card_status: row.card_status,
      card_severity: row.card_severity,
    }));

    const lastRow = this.db
      .query("SELECT COALESCE(MAX(id), 0) AS max_id FROM events")
      .get() as { max_id: number };

    return {
      events,
      last_event_id: events.length > 0 ? events[events.length - 1]!.id : lastRow.max_id,
    };
  }

  requestApproval(
    id: string,
    rawInput: {
      requestedBy: string;
      action: string;
      plan: string;
      risk?: "low" | "medium" | "high";
    },
  ): { card: Card; approval: Approval } {
    this.expireStaleLeasesAndSnoozes();
    const input = RequestApprovalInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): { card: Card; approval: Approval } => {
      const card = this.getCardRowOrThrow(id);
      if (card.status === "kalm") {
        throw new PanikError("CARD_RESOLVED", `Card ${id} is already kalm`, 409);
      }

      const info = this.db
        .query(
          `INSERT INTO approvals (card_id, requested_by, action, plan, risk, state, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(id, input.requestedBy, input.action, input.plan, input.risk, now);

      this.db
        .query("UPDATE cards SET status = 'needs_human', updated_at = ? WHERE id = ?")
        .run(now, id);

      this.insertEvent(
        id,
        input.requestedBy,
        "approval_requested",
        `Approval requested (${input.risk}): ${input.action}`,
        { approval_id: Number(info.lastInsertRowid), action: input.action, risk: input.risk },
        now,
      );

      const approval = rowToApproval(
        this.db
          .query("SELECT * FROM approvals WHERE id = ?")
          .get(Number(info.lastInsertRowid)) as ApprovalRow,
      );

      return {
        card: rowToCard(this.getCardRowOrThrow(id)),
        approval,
      };
    });

    return tx();
  }

  decideApproval(
    approvalId: number,
    rawInput: { state: "approved" | "rejected"; decidedBy?: string; note?: string },
  ): { card: Card; approval: Approval } {
    this.expireStaleLeasesAndSnoozes();
    const input = DecideApprovalInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): { card: Card; approval: Approval } => {
      const existing = this.db
        .query("SELECT * FROM approvals WHERE id = ?")
        .get(approvalId) as ApprovalRow | null;
      if (!existing) {
        throw new PanikError("NOT_FOUND", `Approval #${approvalId} not found`, 404);
      }
      if (existing.state !== "pending") {
        throw new PanikError(
          "ALREADY_DECIDED",
          `Approval #${approvalId} is already ${existing.state}`,
          409,
        );
      }
      if (input.decidedBy.trim().toLowerCase() === existing.requested_by.trim().toLowerCase()) {
        throw new PanikError(
          "SELF_APPROVAL_FORBIDDEN",
          `Requester '${existing.requested_by}' cannot approve or reject their own gate #${approvalId}`,
          403,
        );
      }

      this.db
        .query(
          `UPDATE approvals
           SET state = ?, decided_by = ?, decision_note = ?, decided_at = ?
           WHERE id = ?`,
        )
        .run(input.state, input.decidedBy, input.note ?? null, now, approvalId);

      const card = this.getCardRowOrThrow(existing.card_id);
      if (card.status === "needs_human") {
        const nextStatus: CardStatus =
          input.state === "approved"
            ? card.claimed_by
              ? "investigating"
              : "panik"
            : "panik";
        this.db
          .query("UPDATE cards SET status = ?, updated_at = ? WHERE id = ?")
          .run(nextStatus, now, card.id);
      } else {
        this.db.query("UPDATE cards SET updated_at = ? WHERE id = ?").run(now, card.id);
      }

      this.insertEvent(
        card.id,
        input.decidedBy,
        "approval_decided",
        `Approval #${approvalId} ${input.state}: ${existing.action}${input.note ? ` (${input.note})` : ""}`,
        { approval_id: approvalId, state: input.state, note: input.note ?? null },
        now,
      );

      const updatedApproval = rowToApproval(
        this.db.query("SELECT * FROM approvals WHERE id = ?").get(approvalId) as ApprovalRow,
      );

      return {
        card: rowToCard(this.getCardRowOrThrow(card.id)),
        approval: updatedApproval,
      };
    });

    return tx();
  }

  setStatus(
    id: string,
    rawInput: { status: CardStatus; actor: string; note?: string; snoozeMinutes?: number },
  ): Card {
    this.expireStaleLeasesAndSnoozes();
    const input = SetStatusInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): Card => {
      const card = this.getCardRowOrThrow(id);
      const snoozedUntil =
        input.status === "snoozed"
          ? addMinutesIso(now, input.snoozeMinutes ?? 60)
          : null;
      const resolvedAt = input.status === "kalm" ? now : null;
      const clearLease = input.status === "kalm" || input.status === "panik" || input.status === "snoozed";

      this.db
        .query(
          `UPDATE cards
           SET status = ?,
               snoozed_until = ?,
               resolved_at = ?,
               claimed_by = CASE WHEN ? THEN NULL ELSE claimed_by END,
               lease_expires_at = CASE WHEN ? THEN NULL ELSE lease_expires_at END,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.status,
          snoozedUntil,
          resolvedAt,
          clearLease ? 1 : 0,
          clearLease ? 1 : 0,
          now,
          id,
        );

      this.insertEvent(
        id,
        input.actor,
        "status_change",
        `Status ${card.status} → ${input.status}${input.note ? `: ${input.note}` : ""}`,
        { from: card.status, to: input.status, snoozed_until: snoozedUntil },
        now,
      );

      return rowToCard(this.getCardRowOrThrow(id));
    });

    return tx();
  }

  updateCard(
    id: string,
    rawInput: Record<string, unknown>,
  ): Card {
    this.expireStaleLeasesAndSnoozes();
    const input = UpdateCardInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): Card => {
      const card = this.getCardRowOrThrow(id);
      this.db
        .query(
          `UPDATE cards
           SET title = ?,
               summary = ?,
               kind = ?,
               severity = ?,
               host = ?,
               service = ?,
               autonomy = ?,
               tags_json = ?,
               rca = ?,
               fix_summary = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.title ?? card.title,
          input.summary ?? card.summary,
          input.kind ?? card.kind,
          input.severity ?? card.severity,
          input.host ?? card.host,
          input.service !== undefined ? input.service : card.service,
          input.autonomy ?? card.autonomy,
          input.tags ? JSON.stringify(input.tags) : card.tags_json,
          input.rca !== undefined ? input.rca : card.rca,
          input.fixSummary !== undefined ? input.fixSummary : card.fix_summary,
          now,
          id,
        );

      this.insertEvent(id, input.actor, "evidence", "Card fields updated", null, now);
      return rowToCard(this.getCardRowOrThrow(id));
    });

    return tx();
  }

  resolveCard(
    id: string,
    rawInput: { actor: string; rca?: string; fixSummary: string; note?: string },
  ): Card {
    this.expireStaleLeasesAndSnoozes();
    const input = ResolveCardInputSchema.parse(rawInput);
    const now = this.nowIso();

    const tx = this.db.transaction((): Card => {
      const card = this.getCardRowOrThrow(id);
      this.db
        .query(
          `UPDATE cards
           SET status = 'kalm',
               rca = COALESCE(?, rca),
               fix_summary = ?,
               claimed_by = NULL,
               lease_expires_at = NULL,
               snoozed_until = NULL,
               resolved_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(input.rca ?? null, input.fixSummary, now, now, card.id);

      this.insertEvent(
        card.id,
        input.actor,
        "resolved",
        input.note ? `${input.fixSummary} (${input.note})` : input.fixSummary,
        { rca: input.rca ?? null },
        now,
      );

      return rowToCard(this.getCardRowOrThrow(card.id));
    });

    return tx();
  }

  reopenCard(id: string, actor = "human", note?: string): Card {
    this.expireStaleLeasesAndSnoozes();
    const now = this.nowIso();

    const tx = this.db.transaction((): Card => {
      this.getCardRowOrThrow(id);
      this.db
        .query(
          `UPDATE cards
           SET status = 'panik',
               resolved_at = NULL,
               snoozed_until = NULL,
               claimed_by = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(now, id);

      this.insertEvent(
        id,
        actor,
        "reopened",
        note ? `Reopened: ${note}` : "Reopened back to panik",
        null,
        now,
      );

      return rowToCard(this.getCardRowOrThrow(id));
    });

    return tx();
  }

  resolveByFingerprint(
    fingerprint: string,
    opts: { actor: string; fixSummary: string },
  ): Card | null {
    this.expireStaleLeasesAndSnoozes();
    const active = this.db
      .query(
        `SELECT id FROM cards
         WHERE fingerprint = ? AND status != 'kalm'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(fingerprint) as { id: string } | null;

    if (!active) return null;
    return this.resolveCard(active.id, {
      actor: opts.actor,
      fixSummary: opts.fixSummary,
    });
  }

  getStats(): BoardStats {
    this.expireStaleLeasesAndSnoozes();

    const byStatus = Object.fromEntries(
      CARD_STATUSES.map((status) => [status, 0]),
    ) as Record<CardStatus, number>;

    const statusRows = this.db
      .query("SELECT status, COUNT(*) as cnt FROM cards GROUP BY status")
      .all() as Array<{ status: CardStatus; cnt: number }>;

    for (const row of statusRows) {
      byStatus[row.status] = row.cnt;
    }

    const byHost: Record<string, number> = {};
    const hostRows = this.db
      .query("SELECT host, COUNT(*) as cnt FROM cards WHERE status != 'kalm' GROUP BY host")
      .all() as Array<{ host: string; cnt: number }>;

    for (const row of hostRows) {
      byHost[row.host] = row.cnt;
    }

    const pendingRow = this.db
      .query("SELECT COUNT(*) as cnt FROM approvals WHERE state = 'pending'")
      .get() as { cnt: number };

    const criticalOpenRow = this.db
      .query(
        `SELECT COUNT(*) as cnt FROM cards
         WHERE status != 'kalm' AND status != 'snoozed'
           AND (severity IN ('p0', 'p1') OR status = 'needs_human')`,
      )
      .get() as { cnt: number };

    const totalOpen =
      byStatus.panik +
      byStatus.investigating +
      byStatus.needs_human +
      byStatus.verifying +
      byStatus.snoozed;

    const activeNonSnoozed =
      byStatus.panik + byStatus.investigating + byStatus.needs_human + byStatus.verifying;

    let vibe: BoardVibe = "KALM";
    if (criticalOpenRow.cnt > 0 || pendingRow.cnt > 0) {
      vibe = "FULL PANIK";
    } else if (activeNonSnoozed > 0) {
      vibe = "MILD PANIK";
    }

    const quip =
      vibe === "FULL PANIK"
        ? "Everything is on fire. Coffee required."
        : vibe === "MILD PANIK"
          ? "Mildly borked. Agents are on it."
          : "Zero fires. Inner peace achieved.";

    return {
      vibe,
      quip,
      total_open: totalOpen,
      by_status: byStatus,
      by_host: byHost,
      pending_approvals: pendingRow.cnt,
    };
  }
}
