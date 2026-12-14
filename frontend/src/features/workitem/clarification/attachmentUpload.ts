import type { ClarificationAttachment } from './types';

/** Aligned with ClarificationAttachmentService.MAX_FILE_BYTES; no limit on count or total size. */
export const CLARIFICATION_ATTACHMENT_MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Matches the backend magic-number sniffing whitelist: only these bitmap types may be previewed inline. */
const PREVIEWABLE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

export interface PendingClarificationAttachment {
  /** Stable local identifier (includes a random segment): files with the same name can coexist, and it does not participate in server-side dedupe. */
  key: string;
  file: File;
  /** Object URL for instant local preview of bitmaps; empty for other files, which only show the file name. */
  previewUrl: string | null;
  /** Returned by the server after a successful upload; its presence means it is persisted and can be sent with the message directly. */
  attachment?: ClarificationAttachment;
  /** Visible reason for an upload failure; when set, this attachment cannot be sent with the message. */
  error?: string;
}

let pendingKeySequence = 0;

export function nextPendingAttachmentKey(): string {
  pendingKeySequence += 1;
  return `attachment-${Date.now().toString(36)}-${pendingKeySequence}`;
}

export function isLocallyPreviewable(file: File): boolean {
  return PREVIEWABLE_MIME_TYPES.has((file.type ?? '').toLowerCase());
}

export function createPendingAttachment(file: File): PendingClarificationAttachment {
  return {
    key: nextPendingAttachmentKey(),
    file,
    previewUrl: isLocallyPreviewable(file) ? URL.createObjectURL(file) : null,
  };
}

export function releasePendingAttachment(attachment: PendingClarificationAttachment): void {
  if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
}

/** Files exceeding the per-file limit; the caller is responsible for notifying and discarding them. */
export function oversizeAttachments(files: readonly File[]): File[] {
  return files.filter((file) => file.size > CLARIFICATION_ATTACHMENT_MAX_FILE_BYTES);
}

export function formatAttachmentSize(size: number | null | undefined): string {
  if (!Number.isFinite(size) || !size || size <= 0) return '0 B';
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = size;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}
