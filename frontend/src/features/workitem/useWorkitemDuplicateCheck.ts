import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkWorkitemDuplicates,
  getWorkitemDuplicateCheck,
  type DuplicateCheckResult,
  type DuplicateMatch,
} from './api';

/** Idle wait after typing stops before the duplicate pre-check fires. */
export const DUPLICATE_CHECK_IDLE_MS = 600;
/** Interval and max count for follow-up polls while the intent result is not ready; no unbounded polling. */
export const DUPLICATE_INTENT_POLL_MS = 3000;
export const DUPLICATE_INTENT_MAX_POLLS = 3;

export interface DuplicateCheckModalState {
  open: boolean;
  matches: DuplicateMatch[];
  /** Same-title candidates exceeded the server-side scan limit. */
  truncated: boolean;
  /** Intent detection did not cover all candidates. */
  partial: boolean;
}

export interface UseWorkitemDuplicateCheckOptions {
  title: string;
  excludeWorkitemId?: number | string;
  enabled?: boolean;
}

const EMPTY_STATE: DuplicateCheckModalState = { open: false, matches: [], truncated: false, partial: false };

function mergeMatches(result: DuplicateCheckResult): DuplicateMatch[] {
  const seen = new Set<number>();
  const merged: DuplicateMatch[] = [];
  for (const match of [...(result.exactMatches ?? []), ...(result.intentMatches ?? [])]) {
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      merged.push(match);
    }
  }
  return merged;
}

/**
 * Shared by create/edit: automatically pre-checks duplicate work items once the title is entered.
 * Duplicate-check failures are always silent; late results after submit no longer open the modal;
 * the same title and candidate set only warns once.
 */
export function useWorkitemDuplicateCheck({
  title,
  excludeWorkitemId,
  enabled = true,
}: UseWorkitemDuplicateCheckOptions) {
  const [state, setState] = useState<DuplicateCheckModalState>(EMPTY_STATE);
  const sessionId = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `form-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  const revision = useRef(0);
  const lastShownKey = useRef('');
  /** "title + excluded ID" already confirmed to have no matches; repeated blur on the same title does not re-request. */
  const lastNoMatchKey = useRef('');
  const composing = useRef(false);
  const submitted = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (idleTimer.current) {
      clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const applyResult = useCallback((result: DuplicateCheckResult, baseKey: string) => {
    const matches = mergeMatches(result);
    if (matches.length === 0) {
      lastNoMatchKey.current = baseKey;
      return;
    }
    lastNoMatchKey.current = '';
    // The dedupe key includes the matched candidate set: a new warning is allowed once candidates change.
    const key = `${baseKey}|${matches.map((match) => match.id).sort((left, right) => left - right).join(',')}`;
    if (lastShownKey.current === key) {
      return;
    }
    lastShownKey.current = key;
    setState({ open: true, matches, truncated: Boolean(result.exactTruncated), partial: Boolean(result.intentPartial) });
  }, []);

  const runCheck = useCallback(
    async (value: string) => {
      const trimmed = value.trim();
      if (!enabled || submitted.current || composing.current || !trimmed) {
        return;
      }
      const key = `${trimmed}|${excludeWorkitemId ?? ''}`;
      if (lastNoMatchKey.current === key) {
        return;
      }
      const requestRevision = ++revision.current;
      try {
        const result = await checkWorkitemDuplicates({
          title: trimmed,
          excludeWorkitemId,
          formRequestId: sessionId.current,
        });
        if (requestRevision !== revision.current || submitted.current) {
          return;
        }
        applyResult(result, key);
        const pending = result.intentEnabled && result.checkId
          && (result.intentStatus === 'PENDING' || result.intentStatus === 'RUNNING');
        if (pending) {
          scheduleIntentPoll(result.checkId as number, key, requestRevision, 1);
        }
      } catch {
        // Keep pre-check failures silent: no prompt, and do not block create or save.
      }
    },
    // scheduleIntentPoll only depends on refs and itself, so it stays out of the dependency array
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyResult, enabled, excludeWorkitemId],
  );

  const scheduleIntentPoll = useCallback(
    (checkId: number, key: string, requestRevision: number, attempt: number) => {
      if (attempt > DUPLICATE_INTENT_MAX_POLLS) {
        return;
      }
      pollTimer.current = setTimeout(async () => {
        if (submitted.current || requestRevision !== revision.current) {
          return;
        }
        try {
          const result = await getWorkitemDuplicateCheck(checkId);
          if (submitted.current || requestRevision !== revision.current) {
            return;
          }
          if (result.intentStatus === 'PENDING' || result.intentStatus === 'RUNNING') {
            scheduleIntentPoll(checkId, key, requestRevision, attempt + 1);
            return;
          }
          applyResult(result, key);
        } catch {
          // On query failure, end silently without retrying.
        }
      }, DUPLICATE_INTENT_POLL_MS);
    },
    [applyResult],
  );

  useEffect(() => {
    if (idleTimer.current) {
      clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    if (!enabled || submitted.current || composing.current || !title.trim()) {
      return undefined;
    }
    idleTimer.current = setTimeout(() => {
      idleTimer.current = null;
      void runCheck(title);
    }, DUPLICATE_CHECK_IDLE_MS);
    return () => {
      if (idleTimer.current) {
        clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [enabled, runCheck, title]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const onBlur = useCallback(() => {
    if (!enabled || submitted.current || composing.current) {
      return;
    }
    if (idleTimer.current) {
      clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
    void runCheck(title);
  }, [enabled, runCheck, title]);

  const onCompositionStart = useCallback(() => {
    composing.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    composing.current = false;
  }, []);

  const dismiss = useCallback(() => {
    setState((previous) => ({ ...previous, open: false }));
  }, []);

  /** Call after submit/save: closes the modal and invalidates late results. */
  const markSubmitted = useCallback(() => {
    submitted.current = true;
    revision.current += 1;
    clearTimers();
    setState((previous) => ({ ...previous, open: false }));
  }, [clearTimers]);

  /** Allow warning again when re-entering edit mode. */
  const resetSubmission = useCallback(() => {
    submitted.current = false;
  }, []);

  return {
    modal: state,
    dismiss,
    markSubmitted,
    resetSubmission,
    titleHandlers: {
      onBlur,
      onCompositionStart,
      onCompositionEnd,
    },
  };
}
