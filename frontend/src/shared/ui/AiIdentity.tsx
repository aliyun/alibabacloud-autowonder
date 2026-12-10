import { RobotHeadIcon } from './RobotHeadIcon';
import { Avatar } from 'antd';
import type { CSSProperties } from 'react';

const HUMAN_PALETTE = ['#7A8599', '#B45309', '#0E7490', '#6D28D9', '#9F1239', '#3F6212', '#9A3412', '#155E75'];

/** Human avatar background: a stable color derived from the name, reused in the member table's user column etc. */
export function humanAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return HUMAN_PALETTE[hash % HUMAN_PALETTE.length];
}

const SIZE: Record<'sm' | 'default' | 'lg', number> = { sm: 20, default: 28, lg: 40 };

interface AiIdentityProps {
  name: string | null | undefined;
  /** Renders the violet AI badge (compact contexts such as the assignee column in tables) */
  aiBadge?: boolean;
  /** Renders a circular avatar: AI uses the --aw-ai background, humans get a stable color from the name, with the first character as content. No avatar is rendered by default. */
  avatar?: boolean;
  /** AI avatars use the RobotHeadIcon icon instead of the first character */
  icon?: boolean;
  size?: 'sm' | 'default' | 'lg';
  fallback?: string;
  /** Full name on hover (the complete-information outlet when long names are truncated) */
  title?: string;
  style?: CSSProperties;
}

export function AiIdentity({
  name,
  aiBadge,
  avatar,
  icon,
  size = 'default',
  fallback = '-',
  title,
  style,
}: AiIdentityProps) {
  const displayName = name?.trim() || null;
  return (
    <span title={title} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%', ...style }}>
      {avatar && displayName ? (
        <Avatar
          aria-hidden="true"
          size={SIZE[size]}
          icon={icon ? <RobotHeadIcon aria-hidden="true" /> : undefined}
          style={{
            backgroundColor: aiBadge || icon ? 'var(--aw-ai)' : humanAvatarColor(displayName),
            flexShrink: 0,
            fontSize: size === 'sm' ? 11 : size === 'lg' ? 14 : 12,
          }}
        >
          {!icon ? displayName.slice(0, 1) : null}
        </Avatar>
      ) : null}
      {aiBadge && displayName ? (
        <span
          aria-hidden="true"
          style={{ fontSize: 11, fontWeight: 600, color: 'var(--aw-ai)', background: 'var(--aw-ai-bg)', borderRadius: 3, padding: '0 4px', lineHeight: '16px', height: 16, flexShrink: 0 }}
        >
          AI
        </span>
      ) : null}
      <span style={{ minWidth: 0, flexShrink: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName ?? fallback}</span>
    </span>
  );
}
