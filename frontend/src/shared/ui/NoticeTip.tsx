import type { ReactNode } from 'react';
import { Alert } from 'antd';
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, InfoCircleFilled } from '@ant-design/icons';

export type NoticeTipKind = 'info' | 'success' | 'warning' | 'error';

const ICONS: Record<NoticeTipKind, ReactNode> = {
  info: <InfoCircleFilled aria-hidden="true" />,
  success: <CheckCircleFilled aria-hidden="true" />,
  warning: <ExclamationCircleFilled aria-hidden="true" />,
  error: <CloseCircleFilled aria-hidden="true" />,
};

/**
 * Shared inline alert bar: a "message tip" base component in the same family as message toasts.
 * Unifies the solid icon, title/detail structure and compact width (the .aw-notice-tip contract in crystal.css);
 * pages must no longer assemble their own Alert icons and two-line structures, avoiding visual drift among similar tips.
 */
export function NoticeTip({ kind, title, detail, action, className, style, testId }: {
  kind: NoticeTipKind;
  title: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  testId?: string;
}) {
  return (
    <Alert
      type={kind}
      showIcon
      icon={ICONS[kind]}
      className={['aw-notice-tip', className].filter(Boolean).join(' ') || undefined}
      style={style}
      data-testid={testId}
      message={title}
      description={detail}
      action={action}
    />
  );
}
