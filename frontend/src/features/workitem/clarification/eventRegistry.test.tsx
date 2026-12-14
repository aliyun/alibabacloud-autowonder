import { act } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { renderTimelineNode } from './eventRegistry';
import type { TimelineNode, TimelineNodeKind } from './timeline';

const node = (kind: TimelineNodeKind | string, over: Partial<TimelineNode> = {}): TimelineNode => ({
  id: `${kind}-1-1`,
  kind: kind as TimelineNodeKind,
  turnId: 1,
  eventSeq: 1,
  ...over,
});

describe('renderTimelineNode', () => {
  it('renders text nodes as markdown', () => {
    render(<>{renderTimelineNode(node('text', { text: '**Option**: A' }))}</>);
    expect(screen.getByText('Option').tagName).toBe('STRONG');
  });

  it('renders thinking nodes inside a collapsed disclosure', () => {
    const view = render(<>{renderTimelineNode(node('thinking', { text: 'Let me think' }))}</>);
    expect(screen.getByText('Thinking process')).toBeInTheDocument();
    expect(screen.getByText('Let me think')).toBeInTheDocument();
    expect(view.container.querySelector('details')?.open).toBe(false);
  });

  it('renders tool nodes through the tool call renderer', () => {
    render(<>{renderTimelineNode(node('tool', {
      tool: { callId: 'c1', tool: 'Bash', status: 'completed', toolKind: 'execute', title: 'Run tests' },
    }))}</>);
    expect(screen.getByText('Run tests')).toBeInTheDocument();
  });

  it('renders plan nodes as the checklist card', () => {
    render(<>{renderTimelineNode(node('plan', {
      plan: { entries: [{ content: 'Write tests', priority: 'high', status: 'pending' }] },
    }))}</>);
    expect(screen.getByTestId('plan-entry-pending-0')).toBeInTheDocument();
  });

  it('renders error nodes as danger text and log nodes as a collapsed block', () => {
    const err = render(<>{renderTimelineNode(node('error', { text: 'provider is down' }))}</>);
    expect(screen.getByText('provider is down')).toBeInTheDocument();
    err.unmount();

    render(<>{renderTimelineNode(node('log', { text: 'debug line' }))}</>);
    expect(screen.getByText('Logs')).toBeInTheDocument();
    expect(screen.getByText('debug line')).toBeInTheDocument();
  });

  it('renders nothing for snapshot-only and status nodes', () => {
    const commands = render(<>{renderTimelineNode(node('commands', {
      commands: { availableCommands: [{ name: 'quest' }] },
    }))}</>);
    expect(commands.container.textContent).toBe('');
    commands.unmount();

    const status = render(<>{renderTimelineNode(node('status', { status: 'completed' }))}</>);
    expect(status.container.textContent).toBe('');
  });

  it('renders empty text nodes as nothing rather than a blank bubble', () => {
    const view = render(<>{renderTimelineNode(node('text', { text: '' }))}</>);
    expect(view.container.textContent).toBe('');
  });

  // F5: unregistered eventTypes must leave a trace. Silently dropping them would make new agent capabilities
  // vanish from the frontend without anyone knowing it happened.
  it('falls back to a collapsible raw JSON dump for unknown event types', () => {
    const view = render(<>{renderTimelineNode(node('unknown', {
      raw: { eventType: 'acp_brand_new', payload: { type: 'acp_brand_new', content: 'Future capability' } },
    }))}</>);

    expect(screen.getByText('Unrecognized event: acp_brand_new')).toBeInTheDocument();
    const details = view.container.querySelector('details');
    expect(details?.open).toBe(false);
    const dump = screen.getByTestId('timeline-unknown-raw');
    expect(dump.textContent).toContain('acp_brand_new');
    expect(dump.textContent).toContain('Future capability');

    fireEvent.click(screen.getByText('Unrecognized event: acp_brand_new'));
    expect(dump.textContent).toContain('Future capability');
  });

  it('does not throw on an unknown node without any raw payload', () => {
    expect(() => render(<>{renderTimelineNode(node('unknown'))}</>)).not.toThrow();
    expect(screen.getByText('Unrecognized event: unknown')).toBeInTheDocument();
  });

  it('falls back for a node kind that has no registered renderer at all', () => {
    render(<>{renderTimelineNode(node('acp_future_kind'))}</>);
    expect(screen.getByText('Unrecognized event: acp_future_kind')).toBeInTheDocument();
  });

  // In-progress questions are now handled by the panel's ElicitationWizard overlay; the timeline no longer inlines interactive cards.
  it('renders nothing for a pending elicitation node', () => {
    const view = render(<>{renderTimelineNode(
      node('elicitation', {
        elicitation: {
          requestId: 'req-1',
          message: 'Choose an option',
          requestedSchema: { type: 'object', properties: { q0: { type: 'string', title: 'Option' } } },
          resolved: false,
        },
      }),
    )}</>);
    expect(view.container.textContent).toBe('');
  });

  it('renders a resolved elicitation node as the inline history card', () => {
    render(<>{renderTimelineNode(
      node('elicitation', {
        elicitation: {
          requestId: 'req-1',
          message: 'Choose an option',
          requestedSchema: { type: 'object', properties: { q0: { type: 'string', title: 'Option' } } },
          resolved: true, action: 'accept', content: { q0: 'A' },
        },
      }),
    )}</>);
    expect(screen.getByText('Answered')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('A');
  });

  // Execution detail replay: answered cards must show the original question body, not just the answer.
  // qodercli puts the question on the first line of description; the merged resolved node carries requestedSchema,
  // and the rendering layer must echo the description as well.
  it('renders the question body of a resolved elicitation node, not just the answer', () => {
    render(<>{renderTimelineNode(
      node('elicitation', {
        elicitation: {
          requestId: 'req-1',
          message: 'Answer Questions',
          requestedSchema: {
            type: 'object',
            properties: {
              q0: {
                type: 'string',
                title: 'Tech stack',
                description: 'What tech stack does the project use?\nNext.js full-stack: recommended',
                oneOf: [{ const: 'Next.js full-stack', title: 'Next.js full-stack' }],
              },
            },
          },
          resolved: true, action: 'accept', content: { q0: 'Next.js full-stack' },
        },
      }),
    )}</>);
    expect(screen.getByText('What tech stack does the project use?')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-answer-q0')).toHaveTextContent('Next.js full-stack');
  });

  it('renders nothing for an elicitation node stripped of its payload', () => {
    const view = render(<>{renderTimelineNode(node('elicitation'))}</>);
    expect(view.container.textContent).toBe('');
  });

  it('renders nothing for a tool or plan node stripped of its payload', () => {
    const tool = render(<>{renderTimelineNode(node('tool'))}</>);
    expect(tool.container.textContent).toBe('');
    tool.unmount();

    const plan = render(<>{renderTimelineNode(node('plan'))}</>);
    expect(plan.container.textContent).toBe('');
  });
});


it('updates independently rendered timeline labels while preserving raw provider content', async () => {
  render(<>{renderTimelineNode(node('thinking', { text: '原始思路' }))}{renderTimelineNode(node('unknown', {
    raw: { eventType: 'provider_custom', payload: { type: 'custom', content: '<b>外部内容</b>' } },
  }))}</>);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Thinking process')).toBeInTheDocument();
  expect(screen.getByText('Unrecognized event: provider_custom')).toBeInTheDocument();
  expect(screen.getByText('原始思路')).toBeInTheDocument();
  expect(screen.getByTestId('timeline-unknown-raw')).toHaveTextContent('<b>外部内容</b>');
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByText('Thinking process')).toBeInTheDocument();
});


it('keeps Runtime error text raw across cached locale switches', async () => {
  const text = '回复失败：<b>Runtime</b>';
  const view = render(<>{renderTimelineNode(node('error', { text }))}</>);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(view.container).toHaveTextContent(text);
  expect(view.container.querySelector('b')).toBeNull();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(view.container).toHaveTextContent(text);
});
