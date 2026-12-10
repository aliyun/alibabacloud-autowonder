import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/shared/i18n/format';

const DATE_OPTIONS: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric' };
const TIME_OPTIONS: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false };

/** Two lines: date body + small time text, shared by table time columns; empty/invalid values show "-". With inline, renders as two inline lines (secondary time info beside a tag). */
export function TimeCell({ value, inline }: { value: string | null | undefined; inline?: boolean }) {
  useTranslation();
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const dateText = formatDateTime(date, DATE_OPTIONS);
  const timeText = formatDateTime(date, TIME_OPTIONS);
  if (inline) {
    return (
      <span style={{ display: 'inline-block', verticalAlign: 'middle', marginLeft: 6, whiteSpace: 'nowrap', color: 'var(--aw-text-3)' }}>
        <span style={{ display: 'block' }}>{dateText}</span>
        <span style={{ display: 'block', fontSize: 11 }}>{timeText}</span>
      </span>
    );
  }
  return (
    <div style={{ whiteSpace: 'nowrap' }}>
      <div>{dateText}</div>
      <div style={{ color: 'var(--aw-text-3)', fontSize: 11 }}>{timeText}</div>
    </div>
  );
}
