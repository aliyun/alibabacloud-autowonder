import { i18n } from '@/shared/i18n';
import type { ElicitationField } from './schemaForm';

/** Sentinel value for "Other ideas" in the control value; never appears in the submitted payload. */
export const OTHER_SENTINEL = '__other__';

export type AnswerValues = Record<string, unknown>;
export type OtherText = Record<string, string>;

function isBlank(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  return Array.isArray(value) && value.length === 0;
}

function trimmed(other: OtherText, name: string): string {
  return (other[name] ?? '').trim();
}

function selectedArray(value: unknown): string[] {
  return (value as string[] | undefined) ?? [];
}

/** Whether this field has been answered; reused by the step-dot "answered" state, advance validation and submit validation. */
export function isFieldAnswered(field: ElicitationField, values: AnswerValues, other: OtherText): boolean {
  const value = values[field.name];
  if (field.control === 'select') {
    return value === OTHER_SENTINEL ? trimmed(other, field.name) !== '' : !isBlank(value);
  }
  if (field.control === 'multiselect') {
    const arr = selectedArray(value);
    const real = arr.filter((x) => x !== OTHER_SENTINEL);
    return real.length > 0 || (arr.includes(OTHER_SENTINEL) && trimmed(other, field.name) !== '');
  }
  return !isBlank(value);
}

/**
 * Questions not yet answered. Used before submit to confirm the user really wants to submit with the current answers; history cards also use it
 * to mark "N questions unanswered". The json control spreads its content into arbitrary keys, so the field name itself never appears and must not count as unanswered.
 */
export function unansweredFields(
  fields: ElicitationField[],
  values: AnswerValues,
  other: OtherText,
): ElicitationField[] {
  return fields.filter((field) => field.control !== 'json' && !isFieldAnswered(field, values, other));
}

/**
 * Encode answers back into the original fields declared by the schema: single-select replaces, multiselect appends custom values, text verbatim.
 * Never produce undeclared top-level fields like q0_note — Qoder was observed to filter them out.
 */
export function computeElicitationContent(
  fields: ElicitationField[],
  values: AnswerValues,
  other: OtherText,
): Record<string, unknown> {
  const content: Record<string, unknown> = {};

  for (const field of fields) {
    const value = values[field.name];
    const note = trimmed(other, field.name);

    if (field.control === 'json') {
      if (isBlank(value)) continue;
      try {
        const parsed = JSON.parse(String(value));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          Object.assign(content, parsed as Record<string, unknown>);
        }
      } catch {
        // Invalid JSON is not submitted; validation intercepts it
      }
      continue;
    }

    if (field.control === 'select') {
      if (value === OTHER_SENTINEL) {
        if (note) content[field.name] = note;
      } else if (!isBlank(value)) {
        content[field.name] = value;
      }
      continue;
    }

    if (field.control === 'multiselect') {
      const all = selectedArray(value);
      const arr = all.filter((x) => x !== OTHER_SENTINEL);
      if (all.includes(OTHER_SENTINEL) && note) arr.push(note);
      if (arr.length > 0) content[field.name] = arr;
      continue;
    }

    // text / boolean / number: raw value verbatim (false and 0 are not blank)
    if (!isBlank(value)) content[field.name] = value;
  }

  return content;
}

export interface ElicitationValidation {
  errors: Record<string, string>;
  /** Index of the first question failing required validation; -1 when all pass. */
  firstInvalidIndex: number;
}

export function validateElicitation(
  fields: ElicitationField[],
  values: AnswerValues,
  other: OtherText,
): ElicitationValidation {
  const errors: Record<string, string> = {};
  let firstInvalidIndex = -1;

  fields.forEach((field, index) => {
    if (!field.required) return;
    if (isFieldAnswered(field, values, other)) return;

    const value = values[field.name];
    const otherOnly = field.control === 'select'
      ? value === OTHER_SENTINEL
      : field.control === 'multiselect' && selectedArray(value).includes(OTHER_SENTINEL);
    errors[field.name] = otherOnly ? i18n.t('workitem:clarification.otherRequired') : i18n.t('workitem:clarification.fieldRequired', { label: field.label });
    if (firstInvalidIndex === -1) firstInvalidIndex = index;
  });

  return { errors, firstInvalidIndex };
}
