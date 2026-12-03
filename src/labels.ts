export const LABELS = [
  "incident",
  "access_request",
  "ticket_status",
  "knowledge",
  "clarification_needed",
  "unsupported",
] as const;

export type Label = (typeof LABELS)[number];
