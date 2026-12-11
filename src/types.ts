import { z } from "zod";

export const CARD_STATUSES = [
  "panik",
  "investigating",
  "needs_human",
  "verifying",
  "kalm",
  "snoozed",
] as const;

export const CARD_KINDS = [
  "service_down",
  "host_health",
  "update",
  "hardware_os",
  "drift",
  "manual",
] as const;

export const CARD_SEVERITIES = ["p0", "p1", "p2", "p3"] as const;
export const AUTONOMY_TIERS = ["auto", "ask", "observe"] as const;
export const APPROVAL_RISKS = ["low", "medium", "high"] as const;
export const APPROVAL_STATES = ["pending", "approved", "rejected"] as const;

export const CardStatusSchema = z.enum(CARD_STATUSES);
export const CardKindSchema = z.enum(CARD_KINDS);
export const CardSeveritySchema = z.enum(CARD_SEVERITIES);
export const AutonomyTierSchema = z.enum(AUTONOMY_TIERS);
export const ApprovalRiskSchema = z.enum(APPROVAL_RISKS);
export const ApprovalStateSchema = z.enum(APPROVAL_STATES);
export const EVIDENCE_CONFIDENCES = ["hypothesis", "verified", "ruled_out"] as const;
export const EvidenceConfidenceSchema = z.enum(EVIDENCE_CONFIDENCES);

export type CardStatus = z.infer<typeof CardStatusSchema>;
export type CardKind = z.infer<typeof CardKindSchema>;
export type CardSeverity = z.infer<typeof CardSeveritySchema>;
export type AutonomyTier = z.infer<typeof AutonomyTierSchema>;
export type ApprovalRisk = z.infer<typeof ApprovalRiskSchema>;
export type ApprovalState = z.infer<typeof ApprovalStateSchema>;
export type EvidenceConfidence = z.infer<typeof EvidenceConfidenceSchema>;

export const SEVERITY_RANK: Record<CardSeverity, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

export interface Card {
  id: string;
  title: string;
  summary: string;
  kind: CardKind;
  severity: CardSeverity;
  status: CardStatus;
  host: string;
  service: string | null;
  source: string;
  fingerprint: string | null;
  autonomy: AutonomyTier;
  claimed_by: string | null;
  lease_expires_at: string | null;
  snoozed_until: string | null;
  rca: string | null;
  fix_summary: string | null;
  tags: string[];
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export type EventKind =
  | "created"
  | "claimed"
  | "released"
  | "evidence"
  | "status_change"
  | "approval_requested"
  | "approval_decided"
  | "resolved"
  | "reopened"
  | "webhook_ping";

export interface CardEvent {
  id: number;
  card_id: string;
  actor: string;
  event_type: EventKind;
  body: string;
  data: Record<string, unknown> | null;
  created_at: string;
}

export interface FeedEvent extends CardEvent {
  card_title: string;
  card_host: string;
  card_status: CardStatus;
  card_severity: CardSeverity;
}

export interface Approval {
  id: number;
  card_id: string;
  requested_by: string;
  action: string;
  plan: string;
  risk: ApprovalRisk;
  state: ApprovalState;
  decided_by: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface CardDetail {
  card: Card;
  events: CardEvent[];
  approvals: Approval[];
}

export type BoardVibe = "KALM" | "MILD PANIK" | "FULL PANIK";

export interface BoardStats {
  vibe: BoardVibe;
  quip: string;
  total_open: number;
  by_status: Record<CardStatus, number>;
  by_host: Record<string, number>;
  pending_approvals: number;
}

export const FileCardInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().default(""),
  kind: CardKindSchema.default("manual"),
  severity: CardSeveritySchema.default("p2"),
  host: z.string().trim().min(1).max(80).default("fleet"),
  service: z.string().trim().min(1).max(120).nullable().optional(),
  source: z.string().trim().min(1).max(80).default("manual"),
  fingerprint: z.string().trim().min(1).max(200).nullable().optional(),
  autonomy: AutonomyTierSchema.default("ask"),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  actor: z.string().trim().min(1).max(80).optional(),
});

export type FileCardInput = z.input<typeof FileCardInputSchema>;

export const ListCardsFilterSchema = z.object({
  status: CardStatusSchema.optional(),
  host: z.string().trim().min(1).optional(),
  kind: CardKindSchema.optional(),
  severity: CardSeveritySchema.optional(),
  claimedBy: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  includeKalm: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(100),
});

export type ListCardsFilter = z.input<typeof ListCardsFilterSchema>;

export const ClaimCardInputSchema = z.object({
  agent: z.string().trim().min(1).max(80),
  ttlMinutes: z.number().int().min(1).max(1440).optional(),
  force: z.boolean().default(false),
});

export const ReleaseCardInputSchema = z.object({
  actor: z.string().trim().min(1).max(80),
  note: z.string().trim().optional(),
});

export const AddEvidenceInputSchema = z.object({
  actor: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1),
  confidence: EvidenceConfidenceSchema.optional(),
  commands: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  renewLeaseMinutes: z.number().int().min(1).max(1440).optional(),
});

export const RequestApprovalInputSchema = z.object({
  requestedBy: z.string().trim().min(1).max(80),
  action: z.string().trim().min(1).max(200),
  plan: z.string().trim().min(1),
  risk: ApprovalRiskSchema.default("medium"),
});

export const DecideApprovalInputSchema = z.object({
  state: z.enum(["approved", "rejected"]),
  decidedBy: z.string().trim().min(1).max(80).default("human"),
  note: z.string().trim().optional(),
});

export const SetStatusInputSchema = z.object({
  status: CardStatusSchema,
  actor: z.string().trim().min(1).max(80),
  note: z.string().trim().optional(),
  snoozeMinutes: z.number().int().min(1).max(43200).optional(),
});

export const ResolveCardInputSchema = z.object({
  actor: z.string().trim().min(1).max(80),
  rca: z.string().trim().optional(),
  fixSummary: z.string().trim().min(1),
  note: z.string().trim().optional(),
});

export const UpdateCardInputSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  summary: z.string().trim().optional(),
  kind: CardKindSchema.optional(),
  severity: CardSeveritySchema.optional(),
  host: z.string().trim().min(1).max(80).optional(),
  service: z.string().trim().min(1).max(120).nullable().optional(),
  autonomy: AutonomyTierSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  rca: z.string().trim().nullable().optional(),
  fixSummary: z.string().trim().nullable().optional(),
  actor: z.string().trim().min(1).max(80).default("human"),
});
