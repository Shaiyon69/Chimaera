/** The reasons the shared `content_reports` table accepts. */
export const REPORT_REASONS = [
  "harassment",
  "hate",
  "sexual_content",
  "violence",
  "spam",
  "illegal_activity",
  "privacy",
  "other",
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export const MAX_DETAILS = 1000;
const MAX_CONTENT = 10_000;

export interface ReportTarget {
  type: "message" | "user";
  id: string;
  /** The message as this device reads it; the server only holds ciphertext. */
  content?: string;
}

// Cut by character: half an emoji is not valid text for the database.
const clip = (text: string | undefined, max: number) =>
  [...(text?.trim() ?? "")].slice(0, max).join("") || null;

/** What a report says a message held: its text, then its files by name. */
export const reportedContent = (
  text: string | null,
  files: { file_name: string }[]
) =>
  [text, ...files.map((file) => `[${file.file_name}]`)]
    .filter(Boolean)
    .join("\n");

export const reportRow = (
  reporterId: string,
  target: ReportTarget,
  reason: ReportReason,
  details: string
) => ({
  reporter_id: reporterId,
  target_type: target.type,
  target_id: target.id,
  reason,
  details: clip(details, MAX_DETAILS),
  client_content:
    target.type === "message" ? clip(target.content, MAX_CONTENT) : null,
});
