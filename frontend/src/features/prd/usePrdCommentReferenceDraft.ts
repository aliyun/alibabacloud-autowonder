import { useLayoutEffect, useRef, useState } from 'react';
import { createClientMessageId } from '@/features/workitem/clarification/api';
import { useAuthStore } from '@/shared/auth/store';
import type { CommentReference } from './review';

interface Draft {
  references: CommentReference[];
  requestId: string;
  restored: boolean;
}

function validId(value: unknown): boolean {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    || (typeof value === 'string' && /^[1-9]\d*$/.test(value));
}

function validReference(value: unknown): value is CommentReference {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<CommentReference>;
  return validId(item.id) && validId(item.conversationId) && typeof item.sourceKey === 'string'
    && typeof item.commentText === 'string' && typeof item.selector === 'string';
}

function readDraft(key: string | null): Draft {
  try {
    const raw = key && window.sessionStorage.getItem(key);
    if (raw) {
      const { references, requestId } = JSON.parse(raw);
      if (Array.isArray(references) && references.length && references.every(validReference)
        && typeof requestId === 'string' && requestId.length > 0) {
        return { references, requestId, restored: true };
      }
    }
  } catch { /* A blocked or invalid storage entry falls back to an empty draft. */ }
  return { references: [], requestId: createClientMessageId(), restored: false };
}

function writeDraft(key: string | null, draft: Draft) {
  if (!key) return;
  try {
    if (draft.references.length) {
      const { references, requestId } = draft;
      window.sessionStorage.setItem(key, JSON.stringify({ references, requestId }));
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch { /* Keep the in-memory draft usable when session storage is blocked or full. */ }
}

export function usePrdCommentReferenceDraft(workitemId: string, agentId: number) {
  const userId = useAuthStore(state => state.user?.id);
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  const scope = JSON.stringify([userId, workspaceId, workitemId, agentId]);
  const key = userId != null && workspaceId != null && agentId > 0 ? `aw:prd-comment-draft:${scope}` : null;
  const [current, setCurrent] = useState(() => ({ scope, draft: readDraft(key) }));
  const active = current.scope === scope ? current : { scope, draft: readDraft(key) };
  if (active !== current) setCurrent(active);
  const latest = useRef(active);
  useLayoutEffect(() => { latest.current = active; }, [active]);

  function updateDraft(update: (draft: Draft) => Draft, settlePreviousScope = false) {
    const isActive = latest.current.scope === scope;
    if (!isActive && !settlePreviousScope) return;
    const previous = isActive ? latest.current.draft : readDraft(key);
    const next = update(previous);
    if (next === previous) return;
    writeDraft(key, next);
    if (isActive) {
      latest.current = { scope, draft: next };
      setCurrent(latest.current);
    }
  }

  return { draft: active.draft, updateDraft };
}
