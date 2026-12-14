import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { ElicitationCard } from './ElicitationCard';

const selectSchema = {
  type: 'object',
  title: 'Technology selection',
  properties: {
    q0: {
      type: 'string',
      title: 'Preferred tech stack',
      oneOf: [{ const: 'nextjs', title: 'Next.js full-stack' }, { const: 'vite', title: 'Vite + Spring' }],
    },
  },
  required: ['q0'],
};

// Observed with qodercli: the question body is stuffed into the first line of description, title is only a short topic label,
// and the following `<option>: <description>` lines are option subtitles. The live wizard renders both label and description;
// if an answered card echoed only the label, users would see only the topic and answer in execution details, not the actual question.
// The Chinese samples below are restored persisted content: the tests assert they stay raw (original-content preservation).
const describedSchema = {
  type: 'object',
  title: 'Answer Questions',
  properties: {
    q0: {
      type: 'string',
      title: '技术栈',
      description: '项目采用什么技术栈?(仓库目前是空的,需要先定基础)\nNext.js 全栈: 推荐\nVite + Spring: 前后端分离',
      oneOf: [{ const: 'Next.js 全栈', title: 'Next.js 全栈' }, { const: 'Vite + Spring', title: 'Vite + Spring' }],
    },
  },
  required: ['q0'],
};

// In-progress questions are now handled by the ElicitationWizard overlay; ElicitationCard only does the resolved inline echo.
describe('ElicitationCard (resolved inline display)', () => {
  afterEach(async () => { await act(async () => { await i18n.changeLanguage('zh-CN'); }); });
  it.each([undefined, 'unknown', 'CONFIRMATION_REQUIRED'])('keeps restored questions and answers raw while translating an explicit heading (%s)', async (kind) => {
    const restoredSchema = { ...describedSchema, 'x-autowonder-message-kind': kind };
    render(<ElicitationCard requestId="r1" message="需要你的确认" schema={restoredSchema} resolved action="accept" answers={{ q0: '原始答案 {0}' }} />);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByText(kind === 'CONFIRMATION_REQUIRED' ? 'Your confirmation is needed' : '需要你的确认')).toBeInTheDocument();
    expect(screen.getByText('项目采用什么技术栈?(仓库目前是空的,需要先定基础)')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('原始答案 {0}');
    expect(restoredSchema.properties.q0.description).toBe(describedSchema.properties.q0.description);
  });
  it('echoes the final answered value and marks it Answered', () => {
    render(
      <ElicitationCard requestId="r1" schema={selectSchema} resolved action="accept" answers={{ q0: 'nextjs' }} />,
    );
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('nextjs');
    expect(screen.getByText('Answered')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-submit-r1')).toBeNull();
    expect(screen.queryByTestId('elicitation-skip-r1')).toBeNull();
  });

  // Answered cards in execution details must show the question itself, not just the answer.
  // qodercli puts the question body on the first line of description; label is only a short topic. Without description
  // users would only see the topic and the answer, with no way to tell what was originally asked.
  it('answered cards echo the question body (description), not just the topic label and answer', () => {
    render(
      <ElicitationCard requestId="r1" schema={describedSchema} resolved action="accept" answers={{ q0: 'Next.js 全栈' }} />,
    );
    expect(screen.getByText('项目采用什么技术栈?(仓库目前是空的,需要先定基础)')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('Next.js 全栈');
  });

  // When a reconnect backfill only receives the resolved frame, requestedSchema is missing and the degraded form has only the _raw field;
  // answer key q0 finds no matching field — the card must fall back to showing the raw key + answer without crashing.
  it('falls back to the raw answer key when the schema is missing, without throwing', () => {
    render(
      <ElicitationCard requestId="r1" schema={undefined} resolved action="accept" answers={{ q0: 'A' }} />,
    );
    expect(screen.getByText('q0')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('A');
  });

  it('decline marks it Skipped and does not echo answers', () => {
    render(<ElicitationCard requestId="r1" schema={selectSchema} resolved action="decline" />);
    expect(screen.getByText('Skipped')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-answer-q0')).toBeNull();
  });

  it('cancel marks it Canceled', () => {
    render(<ElicitationCard requestId="r1" schema={selectSchema} resolved action="cancel" />);
    expect(screen.getByText('Canceled')).toBeInTheDocument();
  });

  it('an unknown action marks it Resolved', () => {
    render(<ElicitationCard requestId="r1" schema={selectSchema} resolved />);
    expect(screen.getByText('Resolved')).toBeInTheDocument();
  });

  it('object answers are echoed as JSON', () => {
    render(
      <ElicitationCard requestId="r4" schema={{ anyOf: [] }} resolved action="accept" answers={{ _raw: { nested: true } }} />,
    );
    expect(screen.getByTestId('elicitation-answer-_raw').textContent).toContain('nested');
  });

  // Submitting with only some questions answered was a real incident: answered cards must flag the number of missed questions so users don't think everything was answered.
  it('partially answered cards flag the number of unanswered questions', () => {
    const partialSchema = {
      type: 'object',
      title: 'Requirement clarification',
      properties: {
        q0: { type: 'string', title: 'Tech stack', oneOf: [{ const: 'nextjs', title: 'Next.js' }] },
        q1: { type: 'string', title: 'Additional notes' },
      },
      required: ['q0'],
    };
    render(
      <ElicitationCard requestId="r9" schema={partialSchema} resolved action="accept" answers={{ q0: 'nextjs' }} />,
    );
    expect(screen.getByTestId('elicitation-card-unanswered-r9')).toHaveTextContent('1 questions unanswered');
  });

  it('no unanswered flag when everything was answered or skipped', () => {
    render(
      <ElicitationCard requestId="r8" schema={selectSchema} resolved action="accept" answers={{ q0: 'nextjs' }} />,
    );
    expect(screen.queryByTestId('elicitation-card-unanswered-r8')).toBeNull();
  });

  it('renders only the header without interactive controls when not resolved', () => {
    render(<ElicitationCard requestId="r1" message="Your confirmation is needed" schema={selectSchema} />);
    expect(screen.getByTestId('elicitation-card-r1')).toBeInTheDocument();
    expect(screen.getByText('Your confirmation is needed')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-submit-r1')).toBeNull();
    expect(screen.queryByTestId('elicitation-skip-r1')).toBeNull();
    expect(screen.queryByTestId('elicitation-option-q0-0')).toBeNull();
  });
});
