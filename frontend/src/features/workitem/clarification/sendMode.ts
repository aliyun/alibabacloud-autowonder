import { i18n } from '@/shared/i18n';
/**
 * Send-mode preference for the requirement clarification panel.
 *
 * Default is Shift+Enter to send (consistent with mainstream IM); the choice persists to the user-level `user_setting`,
 * effective across conversations and devices, so there is no localStorage fallback here: local memory would cause
 * a "this machine sends with A, that machine sends with B" divergence.
 */
import { userSettingQueryKey } from '@/features/profile/userSettingApi';

export type SendMode = 'shift-enter' | 'enter';

export const CLARIFICATION_SEND_MODE_KEY = 'clarification_send_mode';

export const DEFAULT_SEND_MODE: SendMode = 'shift-enter';

export const CLARIFICATION_SEND_MODE_QUERY_KEY =
  userSettingQueryKey(CLARIFICATION_SEND_MODE_KEY);

export const SEND_MODE_LABELS: Record<SendMode, string> = {
  get 'shift-enter'() { return i18n.t('workitem:clarification.shiftEnterSend'); },
  get enter() { return i18n.t('workitem:clarification.enterSend'); },
};

export const SEND_MODE_OPTIONS = [
  { value: 'shift-enter' as const, get label() { return SEND_MODE_LABELS['shift-enter']; } },
  { value: 'enter' as const, get label() { return SEND_MODE_LABELS.enter; } },
];

/**
 * value_json is arbitrary JSON: it may be null (never set) or a different shape written by a later version.
 * Any unrecognized value falls back to the default, rather than letting undefined decide whether pressing Enter actually sends.
 */
export function parseSendMode(valueJson: string | null | undefined): SendMode {
  if (valueJson == null) return DEFAULT_SEND_MODE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(valueJson);
  } catch {
    return DEFAULT_SEND_MODE;
  }
  return parsed === 'enter' || parsed === 'shift-enter' ? parsed : DEFAULT_SEND_MODE;
}

export function shouldSendOnKey(
  mode: SendMode,
  event: { key: string; shiftKey: boolean },
): boolean {
  if (event.key !== 'Enter') return false;
  return mode === 'enter' ? !event.shiftKey : event.shiftKey;
}
