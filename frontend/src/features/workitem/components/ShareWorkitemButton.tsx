import { i18n } from '@/shared/i18n';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Tooltip, message } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useQuery } from '@tanstack/react-query';
import { BRANDING_QUERY_KEY, getPublicBranding } from '@/features/platform/brandingApi';
import { resolvePlatformBaseUrl } from '@/features/platform/platformBaseUrl';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { buildWorkitemShareText } from '../shareLink';

/** How long the ✓ feedback stays; consistent with clarification/CopyMessageButton */
export const SHARE_FEEDBACK_MS = 1500;

/** The light gray the work item asks for: one notch weaker than body text, not competing with the right-side action area for attention */
const SHARE_COLOR = 'var(--aw-muted)';

interface ShareWorkitemButtonProps {
  workitemId: number;
  title: string;
}

/** Share entry in the top-right of the detail page: one click copies "link 《title》" and the icon flips to ✓ momentarily.
 *  Deliberately no success message — ✓ plus "Copied" is the feedback itself; only failure needs a message. */
export function ShareWorkitemButton({ workitemId, title }: ShareWorkitemButtonProps) {
  const { t } = useTranslation('workitem');
  const { data: branding } = useQuery({
    queryKey: BRANDING_QUERY_KEY,
    queryFn: getPublicBranding,
  });
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    // StrictMode mounts → unmounts → mounts again: without resetting here, in dev mode the ref would stay
    // false forever and a successful copy would no longer flip to ✓.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleShare = useCallback(async () => {
    const text = buildWorkitemShareText(resolvePlatformBaseUrl(branding), workitemId, title);
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      message.error(i18n.t('workitem:share.copyFailed'));
      return;
    }
    // The component may have unmounted during the await (e.g. navigating from the detail page back to the list);
    // the cleanup already ran, so a new timer could never be cleared — just bail out.
    if (!mountedRef.current) return;
    setCopied(true);
    // Reset the timer on consecutive clicks instead of letting the old timer retract ✓ early
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), SHARE_FEEDBACK_MS);
  }, [branding, workitemId, title]);

  const label = copied ? t('share.copied') : t('share.label');

  return (
    <Tooltip title={copied ? t('share.copiedHint') : t('share.copyHint')}>
      <Button
        data-testid="workitem-share-button"
        type="text"
        size="small"
        icon={copied ? <AwStrokeIcon name="check" /> : <AwStrokeIcon name="share" />}
        // The icon is a decorative svg (aria-hidden); naming it explicitly lets the accessible name switch with the state ("Share" / "Copied")
        aria-label={label}
        style={{ color: SHARE_COLOR }}
        onClick={handleShare}
      >
        {label}
      </Button>
    </Tooltip>
  );
}
