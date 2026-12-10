import { apiClient } from '@/shared/api/client';
import { i18n, normalizeLocale } from '@/shared/i18n';
import { useAuthStore } from '@/shared/auth/store';
import type {
  ClarificationAttachment,
  ClarificationConversation,
  ClarificationTurnEvent,
} from './types';

const base = (workitemId: number | string) =>
  `/api/workitems/${workitemId}/clarification-conversations`;

export function createClientMessageId(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }
  if (typeof webCrypto?.getRandomValues === 'function') {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `fallback-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export async function listClarificationConversations(
  workitemId: number | string,
  agentId: number,
): Promise<ClarificationConversation[]> {
  const resp = await apiClient.get<ClarificationConversation[]>(base(workitemId), {
    params: { agentId },
  });
  return resp.data;
}

/** Latest clarification conversation for the work item (across agents). Returns data=null when the server has no conversation. */
export async function getLatestClarificationConversation(
  workitemId: number | string,
): Promise<ClarificationConversation | null> {
  const resp = await apiClient.get<ClarificationConversation | null>(`${base(workitemId)}/latest`);
  return resp.data ?? null;
}

export async function getOrCreateClarificationConversation(
  workitemId: number | string,
  agentId: number,
): Promise<ClarificationConversation> {
  const resp = await apiClient.post<ClarificationConversation>(base(workitemId), { agentId });
  return resp.data;
}

export async function getClarificationConversation(
  workitemId: number | string,
  conversationId: number,
): Promise<ClarificationConversation> {
  const resp = await apiClient.get<ClarificationConversation>(
    `${base(workitemId)}/${conversationId}`,
  );
  return resp.data;
}

export interface SubmitClarificationTurnOptions {
  attachmentIds?: number[];
  /** Held by the caller so failed retries can reuse it: the server dedupes by it, avoiding two messages from a timeout resend. */
  clientMessageId?: string;
}

export async function submitClarificationTurn(
  workitemId: number | string,
  conversationId: number,
  content: string,
  options: SubmitClarificationTurnOptions = {},
): Promise<void> {
  const clientMessageId = options.clientMessageId ?? createClientMessageId();
  await apiClient.post(`${base(workitemId)}/${conversationId}/turns`, {
    content,
    clientMessageId,
    attachmentIds: options.attachmentIds ?? [],
  });
}

/** 20MB per-file limit, aligned with ClarificationAttachmentService.MAX_FILE_BYTES. */
export async function uploadClarificationAttachment(
  workitemId: number | string,
  conversationId: number,
  file: File,
  options: { signal?: AbortSignal } = {},
): Promise<ClarificationAttachment> {
  const formData = new FormData();
  formData.append('file', file);
  const resp = await apiClient.post<ClarificationAttachment>(
    `${base(workitemId)}/${conversationId}/attachments`,
    formData,
    {
      signal: options.signal,
      transformRequest: [(data, headers) => {
        // Let the browser generate the multipart boundary; do not keep the instance default application/json.
        if (headers) {
          headers.delete?.('Content-Type');
          delete headers['Content-Type'];
          delete headers['content-type'];
        }
        return data;
      }],
    },
  );
  return resp.data;
}

export async function deleteClarificationAttachment(
  workitemId: number | string,
  conversationId: number,
  attachmentId: number,
): Promise<void> {
  await apiClient.delete(`${base(workitemId)}/${conversationId}/attachments/${attachmentId}`);
}

async function attachmentBytes(
  workitemId: number | string,
  conversationId: number,
  attachmentId: number,
  mode: 'preview' | 'download',
): Promise<Blob> {
  // These two endpoints return raw bytes instead of a Result envelope; apiClient's response interceptor would treat that as a failure.
  // window.open is not an option either — workspace permission checks rely on the Authorization header.
  const token = useAuthStore.getState().accessToken;
  const response = await fetch(
    `${base(workitemId)}/${conversationId}/attachments/${attachmentId}/${mode}`,
    {
      headers: {
        'Accept-Language': normalizeLocale(i18n.language),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!response.ok) {
    throw new Error(await attachmentErrorMessage(response));
  }
  return response.blob();
}

async function attachmentErrorMessage(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (text) return text;
  } catch {
    // Binary or empty response body: fall back to the status text.
  }
  return response.statusText || i18n.t('workitem:clarification.attachmentLoadFailed');
}

export async function fetchClarificationAttachmentPreview(
  workitemId: number | string,
  conversationId: number,
  attachmentId: number,
): Promise<Blob> {
  return attachmentBytes(workitemId, conversationId, attachmentId, 'preview');
}

/** Direct browser download: the backend always serves octet-stream + attachment to prevent inline HTML/SVG execution. */
export async function downloadClarificationAttachment(
  workitemId: number | string,
  conversationId: number,
  attachment: Pick<ClarificationAttachment, 'id' | 'name'>,
): Promise<void> {
  const blob = await attachmentBytes(workitemId, conversationId, attachment.id, 'download');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = attachment.name;
  link.rel = 'noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking synchronously would invalidate the URL in Safari/Firefox before the browser takes over the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function cancelClarificationTurn(
  workitemId: number | string,
  conversationId: number,
  turnId: number,
): Promise<void> {
  await apiClient.post(
    `${base(workitemId)}/${conversationId}/turns/${turnId}/cancel`,
  );
}

/** content is carried as a string: requestedSchema is an arbitrary JSON Schema and the answer structure is decided by the agent,
 *  so passing it through to the executor unchanged is safest; neither server nor frontend reorders it. */
export async function replyClarificationElicitation(
  workitemId: number | string,
  conversationId: number,
  requestId: string,
  action: 'accept' | 'decline',
  content?: Record<string, unknown>,
): Promise<void> {
  await apiClient.post(
    `${base(workitemId)}/${conversationId}/elicitations/${encodeURIComponent(requestId)}/reply`,
    { action, content: content ? JSON.stringify(content) : null },
  );
}

/** Opening a conversation triggers an out-of-band command probe: after server-side dedupe the executor is launched to fetch slash commands,
 *  and results are pushed back via the realtime acp_commands event; failures are silent and retried on the next open. */
export async function refreshClarificationCommands(
  workitemId: number | string,
  conversationId: number,
): Promise<void> {
  await apiClient.post(`${base(workitemId)}/${conversationId}/commands/refresh`);
}

/** The existing GET /events only supports afterId with a cap of 200, which cannot fetch a whole turn, hence a dedicated per-turn endpoint. */
export async function getClarificationTurnEvents(
  workitemId: number | string,
  conversationId: number,
  turnId: number,
  afterId?: number,
): Promise<ClarificationTurnEvent[]> {
  const resp = await apiClient.get<ClarificationTurnEvent[]>(
    `${base(workitemId)}/${conversationId}/turns/${turnId}/events`,
    ...(afterId === undefined ? [] : [{ params: { afterId } }]),
  );
  return resp.data;
}
