import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ToolCallNode } from './ToolCallNode';
import type { TimelineToolCall } from '../timeline';

const call = (over: Partial<TimelineToolCall> = {}): TimelineToolCall => ({
  callId: 'c1',
  tool: 'Bash',
  status: 'completed',
  ...over,
});

describe('ToolCallNode', () => {
  it('shows the ACP title instead of the raw tool name when available', () => {
    render(<ToolCallNode tool={call({ toolKind: 'execute', title: 'Run unit tests' })} />);
    expect(screen.getByText('Run unit tests')).toBeInTheDocument();
    expect(screen.getByTestId('tool-icon-execute')).toBeInTheDocument();
  });

  it('ellipsizes a long title while exposing its complete value on hover', () => {
    const title = '/Users/honeyfamily/autowonder_workspaces_qoder_10073/conversations/conv_79/.autowonder/capabilities/hash/package/repos.json';
    render(<ToolCallNode tool={call({ toolKind: 'read', title })} />);

    const titleNode = screen.getByTestId('tool-call-title');
    expect(titleNode).toHaveTextContent(title);
    expect(titleNode).toHaveAttribute('title', title);
    // Single-line ellipsis is handled by the .aw-cl-step > summary .t styles
    expect(titleNode).toHaveClass('t');
    expect(titleNode.closest('summary')).not.toBeNull();
  });

  it('keeps a short title readable and status visible', () => {
    render(<ToolCallNode tool={call({ toolKind: 'read', title: 'Read repo-map.json' })} />);

    expect(screen.getByTestId('tool-call-title')).toHaveTextContent('Read repo-map.json');
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it('falls back to the tool name and a generic icon without ACP data', () => {
    render(<ToolCallNode tool={call({ tool: 'MysteryTool' })} />);
    expect(screen.getByText('MysteryTool')).toBeInTheDocument();
    expect(screen.getByTestId('tool-icon-other')).toBeInTheDocument();
  });

  it('maps every declared ACP kind to its own icon', () => {
    const kinds = ['execute', 'read', 'edit', 'delete', 'move', 'search', 'think', 'fetch', 'other'] as const;
    for (const kind of kinds) {
      const view = render(<ToolCallNode tool={call({ toolKind: kind })} />);
      expect(screen.getByTestId(`tool-icon-${kind}`)).toBeInTheDocument();
      view.unmount();
    }
  });

  it('falls back to the generic icon for a kind outside the declared enum', () => {
    // toolKind is JSON passed through verbatim by the executor; when ACP extends the enum we must not render an icon-less blank
    render(<ToolCallNode tool={call({ toolKind: 'teleport' as never })} />);
    expect(screen.getByTestId('tool-icon-other')).toBeInTheDocument();
  });

  it('tags the call status so failures stand out', () => {
    const failed = render(<ToolCallNode tool={call({ status: 'failed' })} />);
    expect(screen.getByText('Failed')).toHaveClass('aw-cl-st-fail');
    failed.unmount();

    const done = render(<ToolCallNode tool={call({ status: 'completed' })} />);
    expect(done.container.querySelector('.aw-cl-st-ok')).not.toBeNull();
    done.unmount();

    const running = render(<ToolCallNode tool={call({ status: 'running' })} />);
    expect(running.container.querySelector('.aw-cl-st-run')).not.toBeNull();
  });

  // F23: diffs are the only evidence of "what the Agent changed"; the path and both sides of the text must be shown.
  it('renders diffs with their path and both sides of the change', () => {
    render(
      <ToolCallNode
        tool={call({
          toolKind: 'edit',
          title: 'Edit hooks.ts',
          diffs: [
            { path: 'src/hooks.ts', oldText: 'const a = 1;', newText: 'const a = 2;' },
            { path: 'src/new.ts', oldText: null, newText: 'created' },
          ],
        })}
      />,
    );

    const first = screen.getByTestId('tool-diff-0');
    expect(first).toHaveTextContent('src/hooks.ts');
    expect(screen.getByTestId('tool-diff-old-0')).toHaveTextContent('const a = 1;');
    expect(screen.getByTestId('tool-diff-new-0')).toHaveTextContent('const a = 2;');

    // A newly created file has no oldText; do not render an empty deletion block
    expect(screen.getByTestId('tool-diff-1')).toHaveTextContent('src/new.ts');
    expect(screen.queryByTestId('tool-diff-old-1')).toBeNull();
    expect(screen.getByTestId('tool-diff-new-1')).toHaveTextContent('created');
  });

  it('renders a diff with only an old side when content was deleted', () => {
    render(
      <ToolCallNode
        tool={call({ diffs: [{ path: 'src/gone.ts', oldText: 'bye' }] })}
      />,
    );
    expect(screen.getByTestId('tool-diff-old-0')).toHaveTextContent('bye');
    expect(screen.queryByTestId('tool-diff-new-0')).toBeNull();
  });

  // F24: terminal output arrives via non-standard _meta; rendering it as a terminal block makes it readable.
  it('renders terminal output as a terminal block', () => {
    render(<ToolCallNode tool={call({ toolKind: 'execute', terminalOutput: '$ ls\nREADME.md' })} />);
    const terminal = screen.getByTestId('tool-terminal-output');
    expect(terminal).toHaveTextContent('README.md');
    expect(terminal.tagName).toBe('PRE');
  });

  it('renders locations, input and output details when present', () => {
    render(
      <ToolCallNode
        tool={call({
          toolKind: 'read',
          locations: [{ path: 'src/a.ts', line: 12 }, { path: 'src/b.ts' }],
          input: '{"path":"src/a.ts"}',
          output: 'file content',
        })}
      />,
    );

    expect(screen.getByTestId('tool-locations')).toHaveTextContent('src/a.ts:12');
    expect(screen.getByTestId('tool-locations')).toHaveTextContent('src/b.ts');
    expect(screen.getByTestId('tool-input')).toHaveTextContent('src/a.ts');
    expect(screen.getByTestId('tool-output')).toHaveTextContent('file content');
  });

  it('renders nothing extra for a bare call', () => {
    render(<ToolCallNode tool={call()} />);
    expect(screen.queryByTestId('tool-locations')).toBeNull();
    expect(screen.queryByTestId('tool-input')).toBeNull();
    expect(screen.queryByTestId('tool-output')).toBeNull();
    expect(screen.queryByTestId('tool-terminal-output')).toBeNull();
    expect(screen.queryByTestId('tool-diff-0')).toBeNull();
  });

  it('ignores an empty diff array instead of rendering an empty diff section', () => {
    render(<ToolCallNode tool={call({ diffs: [] })} />);
    expect(screen.queryByTestId('tool-diffs')).toBeNull();
  });
});
