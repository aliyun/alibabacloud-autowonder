import { useTranslation } from 'react-i18next';
import { i18n } from '@/shared/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Tooltip, message } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

/** How long the ✓ feedback stays; matches spec D1 */
export const COPY_FEEDBACK_MS = 1500;

interface CopyMessageButtonProps {
  text: string;
  /** Idle-state label; the copied state is fixed to "Copied" */
  label?: string;
}

/** Copies a piece of text on a single click; the icon flips to ✓ instantly. Deliberately no antd message:
 *  the ✓ itself is the feedback, and a toast on top would be double feedback (only failure needs a message, since there is no visible failure state). */
export function CopyMessageButton({ text, label }: CopyMessageButtonProps) {
  const { t } = useTranslation('workitem');
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const handleCopy = useCallback(async () => {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      message.error(i18n.t('workitem:clarification.copyFailed'));
      return;
    }
    // It may already have unmounted during the await (e.g. a ghost bubble replaced by a persisted turn);
    // the cleanup function has already run by then, so a timer scheduled now could never be cleared — just bail out.
    if (!mountedRef.current) return;
    setCopied(true);
    // Reset the timer on consecutive clicks instead of letting the old timer retract the ✓ early
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
  }, [text]);

  const name = copied ? t('clarification.copied') : label ?? t('clarification.copy');

  return (
    <Tooltip title={name}>
      <Button
        type="text"
        size="small"
        icon={copied ? <AwStrokeIcon name="check" /> : <AwStrokeIcon name="copy" />}
        aria-label={name}
        data-testid="copy-message-button"
        onClick={handleCopy}
      />
    </Tooltip>
  );
}
