import { formatDateTime } from '@/shared/i18n/format';
import { useTranslation } from 'react-i18next';
import { Tooltip } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import type { WorkitemOrigin } from '../../../shared/types/workitem';

interface ScheduledExecutionBadgeProps {
  scheduledStartAt?: string | null;
  scheduledStartTriggeredAt?: string | null;
  origin?: WorkitemOrigin | null;
  gmtCreate?: string | null;
}

function formatTime(value: string): string {
  return formatDateTime(value);
}

/** Inline centering: -1.5px compensates for the baseline offset of the 13px font size; even if the icon sits slightly below the baseline it won't press on the glyphs. */
const badgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  verticalAlign: '-1.5px',
} as const;

/**
 * Scheduled execution indicator: shown continuously for any scheduled work item, covering three states —
 * a planned time is configured (awaiting trigger), derived from a 7×24 scheduled task (trigger time is the
 * work item creation time), and the planned execution has been triggered (the actual trigger time recorded
 * by the backend).
 */
export function ScheduledExecutionBadge({
  scheduledStartAt,
  scheduledStartTriggeredAt,
  origin,
  gmtCreate,
}: ScheduledExecutionBadgeProps) {
  const { t } = useTranslation('workitem');
  if (scheduledStartAt) {
    return (
      <Tooltip title={t('schedule.execution', { time: formatTime(scheduledStartAt) })}>
        <span role="img" aria-label={t('schedule.aria')} style={{ ...badgeStyle, color: 'var(--aw-accent-text)' }}><AwStrokeIcon name="clock" size={12} /></span>
      </Tooltip>
    );
  }
  if (origin?.type === 'SCHEDULED_TASK_RUN' && gmtCreate) {
    const taskName = origin.scheduledTaskName || origin.scheduledTaskId;
    return (
      <Tooltip title={t('schedule.taskExecution', { name: taskName ?? '', time: formatTime(gmtCreate) })}>
        <span role="img" aria-label={t('schedule.taskAria')} style={{ ...badgeStyle, color: 'var(--aw-success-deep)' }}><AwStrokeIcon name="clock" size={12} /></span>
      </Tooltip>
    );
  }
  if (scheduledStartTriggeredAt) {
    return (
      <Tooltip title={t('schedule.triggered', { time: formatTime(scheduledStartTriggeredAt) })}>
        <span role="img" aria-label={t('schedule.triggeredAria')} style={{ ...badgeStyle, color: 'var(--aw-muted)' }}><AwStrokeIcon name="clock" size={12} /></span>
      </Tooltip>
    );
  }
  return null;
}
