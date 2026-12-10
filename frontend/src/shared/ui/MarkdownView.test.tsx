import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MarkdownView } from './MarkdownView';

describe('MarkdownView', () => {
  it('keeps very large authored content intact without building a Markdown tree', () => {
    const content = '# Large original\n' + '* unclosed '.repeat(10_000);
    const { container } = render(<MarkdownView content={content} />);
    expect(container.querySelector('pre')?.textContent).toBe(content);
    expect(container.querySelector('h1')).toBeNull();
  });
  it.each(['（head 510042516）', '，请查看', '。', '【报告】'])('keeps adjacent prose outside bare URL links: %s', suffix => {
    const url = 'https://github.com/aliyun/terraform-provider-alicloud/pull/10748';
    const { container } = render(<MarkdownView content={`PR: ${url}${suffix}`} />);
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveTextContent(url);
    expect(link.textContent).toBe(url);
    expect(container.textContent).toBe(`PR: ${url}${suffix}`);
  });

  it('preserves explicit destinations, encoded punctuation, balanced ASCII parentheses and code', () => {
    const { container } = render(<MarkdownView content={'[explicit](https://example.com/（head)\n\n<https://example.com/（head>\n\nhttps://example.com/%EF%BC%88head\n\nhttps://example.com/wiki/Example_(test)\n\n`https://example.com/（head`'} />);
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      'https://example.com/%EF%BC%88head',
      'https://example.com/%EF%BC%88head',
      'https://example.com/%EF%BC%88head',
      'https://example.com/wiki/Example_(test)',
    ]);
    expect(container.querySelector('code')).toHaveTextContent('https://example.com/（head');
  });

  it('ignores null member names when highlighting mentions', () => {
    render(
      <MarkdownView
        content="Please ask @Valid Member to handle it"
        mentionNames={[null, undefined, '  Valid Member  ']}
      />,
    );

    expect(screen.getByText('@Valid Member')).toBeInTheDocument();
  });

  it('renders an explicit warning in bold red while sanitizing authored styles', () => {
    const reminder = 'Before running start, stop executor processes such as Chief that were launched manually during the earlier guide, then launch via the unified script to avoid duplicate connections from the same executor.';
    render(<MarkdownView content={`<span data-type="warning" style="position:fixed" onclick="alert(1)">${reminder}</span>`} />);
    const warning = screen.getByText(reminder);
    expect(warning.tagName).toBe('STRONG');
    expect(warning).toHaveStyle({ color: '#cf1322', fontWeight: '700' });
    expect(warning.style.position).toBe('');
    expect(warning).not.toHaveAttribute('onclick');
  });

  it('renders sanitized Aone html as readable rich text', () => {
    render(
      <MarkdownView
        content={'<article class="4ever-article"><p style="text-align:left"><span data-type="text">Resource use-case link: </span><a href="https://api.example.com/#/autotest?groupId=1&amp;quickItem=released" onclick="alert(1)" target="_blank" rel="noopener noreferrer"><span data-type="text">https://api.example.com/#/autotest?groupId=1&amp;quickItem=released</span></a></p></article>'}
      />,
    );

    expect(screen.getByText('Resource use-case link:')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'https://api.example.com/#/autotest?groupId=1&quickItem=released' });
    expect(link).toHaveAttribute('href', 'https://api.example.com/#/autotest?groupId=1&quickItem=released');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).not.toHaveAttribute('onclick');
  });

  it('renders both inline images from a rich-text body without changing their URLs', () => {
    const urls = ['one.png', 'two.png'].map(name => (
      `https://workitems.example.test/v2/api/workitem/adapter/file/url?fileIdentifier=workitem%2Fexample%2F0%2F${name}&download=false`
    ));
    render(<MarkdownView content={`<article><p>Namespace</p>${urls.map((url, index) => (
      `<p><img src="${url.replaceAll('&', '&amp;')}" alt="Screenshot ${index + 1}" /></p>`
    )).join('')}</article>`} />);

    expect(screen.getAllByRole('img').map(image => image.getAttribute('src'))).toEqual(urls);
    expect(screen.getByRole('img', { name: 'Screenshot 1' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Screenshot 2' })).toBeInTheDocument();
    expect(screen.getByText('Namespace')).toBeInTheDocument();
  });

  it('renders Markdown images with their accessible label and title', () => {
    render(<MarkdownView content={'![Screenshot](/images/namespace.png "Namespace settings")'} />);

    const image = screen.getByRole('img', { name: 'Screenshot' });
    expect(image).toHaveAttribute('src', '/images/namespace.png');
    expect(image).toHaveAttribute('title', 'Namespace settings');
  });

  it('removes inline image handlers and styles while preserving a safe source', () => {
    render(<MarkdownView content={'<img src="https://example.com/screenshot.png" alt="Screenshot" onerror="alert(1)" onload="alert(2)" style="position:fixed" />'} />);

    const image = screen.getByRole('img', { name: 'Screenshot' });
    expect(image).toHaveAttribute('src', 'https://example.com/screenshot.png');
    expect(image).not.toHaveAttribute('onerror');
    expect(image).not.toHaveAttribute('onload');
    expect(image).not.toHaveAttribute('style');
  });

  it.each(['javascript:alert(1)', 'data:image/svg+xml,%3Csvg%20onload=alert(1)%3E'])('removes unsafe image source %s', source => {
    render(<MarkdownView content={`<img src="${source}" alt="Unsafe screenshot" />`} />);

    expect(screen.getByRole('img', { name: 'Unsafe screenshot' })).not.toHaveAttribute('src');
  });

  it('opens explicit, bare, relative, mailto and raw html links in a new tab with safe rel', () => {
    render(
      <MarkdownView
        content={[
          '[Document](https://example.com/doc)',
          '',
          'https://example.com/bare',
          '',
          '[In-app](/workitems/56329)',
          '',
          '[Email](mailto:dev@example.com)',
          '',
          '<a href="https://api.aliyun-inc.com/#/autotest?groupId=1&amp;quickItem=released" target="_blank" rel="noopener noreferrer">Aone</a>',
        ].join('\n')}
      />,
    );

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(5);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://example.com/doc',
      'https://example.com/bare',
      '/workitems/56329',
      'mailto:dev@example.com',
      'https://api.aliyun-inc.com/#/autotest?groupId=1&quickItem=released',
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.getByRole('link', { name: 'Document' })).toHaveTextContent('Document');
  });

  it('normalizes an explicit non-blank target on raw html links to a new tab', () => {
    render(<MarkdownView content={'<a href="https://example.com/doc" target="_self">Document</a>'} />);

    const link = screen.getByRole('link', { name: 'Document' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('href', 'https://example.com/doc');
  });

  it('allows long urls and json snippets to wrap inside workitem content', () => {
    const { container } = render(
      <MarkdownView
        content={'https://api.example.com/#/autotest/testcase?tenantUuid=1937c68ef059446285d1cf73b3ca9635&groupId=9404ce7a251547d1bf7fedc97be7daf1\n\n{"RequestId":"286BE045-6290-55A7-AF7C-AAD07A9EB421","Message":"ReplicaPairId is mandatory for this action."}'}
      />,
    );

    expect(container.firstElementChild).toHaveStyle({
      overflowWrap: 'anywhere',
      wordBreak: 'break-word',
      maxWidth: '100%',
    });
  });

  it('contains a long fenced code line in a horizontally scrollable pre', () => {
    const longLine = `MCP error -32602: Structured content does not match the tool's output schema: ${'data/assigneeName must be string, '.repeat(8)}`;
    const { container } = render(
      <MarkdownView content={['```', longLine, '```'].join('\n')} />,
    );

    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    // jsdom's computed style omits default values; assert the inline declarations directly
    expect(pre).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' });
    expect(pre).toHaveTextContent('MCP error -32602');
  });

  it('keeps the reported workitem body code block contained without losing text', () => {
    const { container } = render(
      <MarkdownView
        content={[
          'On the work item detail page, the work item body sometimes overflows the body area to the right',
          '',
          '```',
          'autowonder_get_workitem (autowonder MCP Server)',
          'failed',
          'Output',
          "MCP error -32602: Structured content does not match the tool's output schema: data/assigneeName must be string, data/assigneeDisplayName must be string",
          '```',
        ].join('\n')}
      />,
    );

    expect(container).toHaveTextContent('On the work item detail page, the work item body sometimes overflows the body area to the right');
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    expect(pre).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' });
    expect(pre).toHaveTextContent('data/assigneeDisplayName must be string');
  });

  it('contains every pre when the content has several code blocks', () => {
    const { container } = render(
      <MarkdownView
        content={[
          '```',
          'a'.repeat(200),
          '```',
          '',
          'Middle body paragraph',
          '',
          '```json',
          `{"key":"${'v'.repeat(200)}"}`,
          '```',
        ].join('\n')}
      />,
    );

    const pres = container.querySelectorAll('pre');
    expect(pres).toHaveLength(2);
    pres.forEach((pre) => expect(pre).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' }));
    expect(container).toHaveTextContent('Middle body paragraph');
  });

  it('does not pull inline code into the pre containment', () => {
    const { container } = render(
      <MarkdownView content={'The `inline-code` in the body should not be treated as a code block'} />,
    );

    expect(container.querySelector('pre')).toBeNull();
    const code = container.querySelector('code');
    expect(code).not.toBeNull();
    expect(code).toHaveTextContent('inline-code');
  });

  it('keeps artifact paths inside fenced code blocks as contained code, not links', () => {
    const { container } = render(
      <MarkdownView
        content={'```text\nartifacts/output/deliverables/report.md\n```'}
        artifacts={[{
          id: 7,
          workitemId: 1,
          dispatchId: 2,
          name: 'artifacts/output/deliverables/report.md',
          type: 'DELIVERABLE',
          size: 100,
          gmtCreate: '2026-07-28T10:00:00Z',
        }]}
      />,
    );

    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    expect(pre).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' });
    expect(pre).toHaveTextContent('artifacts/output/deliverables/report.md');
    expect(screen.queryByRole('button', { name: /Open artifact/ })).not.toBeInTheDocument();
  });

  it('forces normal white-space so an inherited pre-wrap parent cannot create blank line gaps', () => {
    const { container } = render(
      <div style={{ whiteSpace: 'pre-wrap' }}>
        <MarkdownView content={'Paragraph one: the goal is clear.\n\nParagraph two: the scope is converged.'} />
      </div>,
    );

    // The container itself is a div; drill down one more level to reach the MarkdownView root node
    const mdRoot = container.querySelector('div > div > div');
    expect(mdRoot).not.toBeNull();
    // jsdom's computed style omits default values; assert the inline declarations directly
    expect((mdRoot as HTMLElement).style.whiteSpace).toBe('normal');
    expect(screen.getByText(/Paragraph one: the goal is clear./)).toBeInTheDocument();
    expect(screen.getByText(/Paragraph two: the scope is converged./)).toBeInTheDocument();
  });

  it('renders a matched artifact path as a clickable link', async () => {
    const onArtifactClick = vi.fn();
    render(
      <MarkdownView
        content="Evidence: artifacts/output/deliverables/report.md"
        artifacts={[{
          id: 7,
          workitemId: 1,
          dispatchId: 2,
          name: 'deliverables/report.md',
          type: 'DELIVERABLE',
          size: 100,
          gmtCreate: '2026-07-28T10:00:00Z',
        }]}
        onArtifactClick={onArtifactClick}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Open artifact artifacts/output/deliverables/report.md' }));

    expect(onArtifactClick).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
  });

  it('renders task package artifact paths as clickable links', async () => {
    const onArtifactClick = vi.fn();
    render(
      <MarkdownView
        content="Test report: artifacts/input/teammates/测试工程师/artifacts/output/deliverables/step-400174-test-report.md"
        artifacts={[
          {
            id: 26007,
            workitemId: 12636,
            dispatchId: 10834,
            name: 'artifacts/output/deliverables/step-400174-test-report.md',
            type: 'DELIVERABLE',
            size: 3439,
            gmtCreate: '2026-07-28T10:00:00Z',
          },
          {
            id: 51432,
            workitemId: 12636,
            dispatchId: 10851,
            name: 'artifacts/output/deliverables/step-400174-test-report.md',
            type: 'DELIVERABLE',
            size: 3439,
            gmtCreate: '2026-07-28T12:00:00Z',
          },
        ]}
        onArtifactClick={onArtifactClick}
      />,
    );

    await userEvent.click(screen.getByRole('button', {
      name: 'Open artifact artifacts/input/teammates/测试工程师/artifacts/output/deliverables/step-400174-test-report.md',
    }));

    expect(onArtifactClick).toHaveBeenCalledWith(expect.objectContaining({ id: 51432 }));
  });

  it('renders backticked artifact paths as clickable links', async () => {
    const onArtifactClick = vi.fn();
    render(
      <MarkdownView
        content={[
          '## Evidence',
          '- Completion report: `artifacts/output/deliverables/step-400176-completion-report.md`',
          '- Deployment verification: `artifacts/output/evidence/step-400175-aone-mix-capability-assessment.md`',
          '- Test report: `artifacts/input/teammates/测试工程师/artifacts/output/deliverables/step-400174-test-report.md`',
        ].join('\n')}
        artifacts={[
          {
            id: 51418,
            workitemId: 12636,
            dispatchId: 10851,
            name: 'artifacts/output/deliverables/step-400176-completion-report.md',
            type: 'DELIVERABLE',
            size: 6044,
            gmtCreate: '2026-07-28T10:00:00Z',
          },
          {
            id: 51415,
            workitemId: 12636,
            dispatchId: 10851,
            name: 'artifacts/output/evidence/step-400175-aone-mix-capability-assessment.md',
            type: 'EVIDENCE',
            size: 3865,
            gmtCreate: '2026-07-28T10:00:00Z',
          },
          {
            id: 26007,
            workitemId: 12636,
            dispatchId: 10834,
            name: 'artifacts/output/deliverables/step-400174-test-report.md',
            type: 'DELIVERABLE',
            size: 3439,
            gmtCreate: '2026-07-27T10:00:00Z',
          },
          {
            id: 51432,
            workitemId: 12636,
            dispatchId: 10851,
            name: 'artifacts/output/deliverables/step-400174-test-report.md',
            type: 'DELIVERABLE',
            size: 3439,
            gmtCreate: '2026-07-28T12:00:00Z',
          },
        ]}
        onArtifactClick={onArtifactClick}
      />,
    );

    await userEvent.click(screen.getByRole('button', {
      name: 'Open artifact artifacts/output/deliverables/step-400176-completion-report.md',
    }));
    await userEvent.click(screen.getByRole('button', {
      name: 'Open artifact artifacts/output/evidence/step-400175-aone-mix-capability-assessment.md',
    }));
    await userEvent.click(screen.getByRole('button', {
      name: 'Open artifact artifacts/input/teammates/测试工程师/artifacts/output/deliverables/step-400174-test-report.md',
    }));

    expect(onArtifactClick).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 51418 }));
    expect(onArtifactClick).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 51415 }));
    expect(onArtifactClick).toHaveBeenNthCalledWith(3, expect.objectContaining({ id: 51432 }));
  });

  it('keeps artifact-looking paths inside fenced code blocks as code', () => {
    render(
      <MarkdownView
        content={'```text\nartifacts/output/deliverables/report.md\n```'}
        artifacts={[{
          id: 7,
          workitemId: 1,
          dispatchId: 2,
          name: 'artifacts/output/deliverables/report.md',
          type: 'DELIVERABLE',
          size: 100,
          gmtCreate: '2026-07-28T10:00:00Z',
        }]}
      />,
    );

    expect(screen.getByText('artifacts/output/deliverables/report.md')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open artifact/ })).not.toBeInTheDocument();
  });

  it('renders gfm pipe tables as real tables', () => {
    const { container } = render(
      <MarkdownView
        content={['| Column A | Column B |', '| --- | --- |', '| Value 1 | Value 2 |'].join('\n')}
      />,
    );

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(screen.getAllByRole('columnheader').map((el) => el.textContent)).toEqual(['Column A', 'Column B']);
    expect(screen.getAllByRole('cell').map((el) => el.textContent)).toEqual(['Value 1', 'Value 2']);
  });

  it('renders gfm strikethrough as del elements', () => {
    const { container } = render(<MarkdownView content="~~Deprecated~~ plan" />);

    const del = container.querySelector('del');
    expect(del).not.toBeNull();
    expect(del).toHaveTextContent('Deprecated');
  });

  it('renders task list checkboxes as read-only markdown', () => {
    render(<MarkdownView content={'- [x] Done\n- [ ] To do'} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    expect(boxes.every((box) => (box as HTMLInputElement).disabled)).toBe(true);
  });

  it('keeps unmatched artifact-looking paths as plain text', () => {
    render(<MarkdownView content="Evidence: artifacts/output/deliverables/missing.md" artifacts={[]} />);

    expect(screen.getByText(/artifacts\/output\/deliverables\/missing.md/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open artifact/ })).not.toBeInTheDocument();
  });

  it('does not link artifact-looking paths inside existing markdown links or urls', () => {
    const { container } = render(
      <MarkdownView
        content={'[Report](artifacts/output/deliverables/report.md)\nhttps://example.com/deliverables/report.md\nEvidence: artifacts/output/deliverables/report.md'}
        artifacts={[{
          id: 7,
          workitemId: 1,
          dispatchId: 2,
          name: 'deliverables/report.md',
          type: 'DELIVERABLE',
          size: 100,
          gmtCreate: '2026-07-28T10:00:00Z',
        }]}
      />,
    );

    expect(screen.getByRole('link', { name: 'Report' })).toHaveAttribute('href', 'artifacts/output/deliverables/report.md');
    expect(container).toHaveTextContent('https://example.com/deliverables/report.md');
    expect(screen.getAllByRole('button', { name: /Open artifact/ })).toHaveLength(1);
  });

  it('skips null or undefined mention names instead of crashing render', () => {
    render(
      <MarkdownView
        content="Please ask @Zhang San to confirm the conclusion"
        mentionNames={['Zhang San', null, undefined, '   ']}
      />,
    );

    const mention = screen.getByText('@Zhang San');
    expect(mention).toHaveAttribute('data-type', 'mention');
    const html = renderToStaticMarkup(<MarkdownView content="Please ask @Zhang San to confirm the conclusion" mentionNames={['Zhang San']} />);
    expect(html).toContain('color:var(--aw-accent-text)');
    expect(html).toContain('background-color:rgba(var(--aw-accent-rgb),.10)');
    expect(screen.getByText(/confirm the conclusion/)).toBeInTheDocument();
  });

  it('renders without crashing when content is null', () => {
    const { container } = render(<MarkdownView content={null as unknown as string} mentionNames={['Zhang San']} />);
    expect(container.firstElementChild).toBeInTheDocument();
  });

  describe('relative links', () => {
    it('hands resolvable relative links to the caller as in-app buttons', async () => {
      const open = vi.fn();
      render(<MarkdownView content={'[Release rules](./project_release.md)'} resolveRelativeLink={() => open} />);
      const button = screen.getByRole('button', { name: 'Release rules' });
      expect(button).toHaveClass('aw-markdown-relative-link');
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      await userEvent.click(button);
      expect(open).toHaveBeenCalledTimes(1);
    });

    it('degrades unresolved relative links to plain text without navigation', () => {
      const { container } = render(
        <MarkdownView content={'Index: [Missing document](missing_note.md)'} resolveRelativeLink={() => null} />,
      );
      const plain = container.querySelector('.aw-markdown-unresolved-link');
      expect(plain).toHaveTextContent('Missing document');
      expect(screen.queryByRole('button', { name: 'Missing document' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('keeps absolute, hash and external links as new-tab anchors', () => {
      render(
        <MarkdownView
          content={'[External](https://example.com/spec) [In-app](/workitems) [Anchor](#section)'}
          resolveRelativeLink={() => { throw new Error('must not resolve non-relative hrefs'); }}
        />,
      );
      const links = screen.getAllByRole('link');
      expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://example.com/spec', '/workitems', '#section']);
      links.forEach((link) => {
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      });
    });

    it('leaves every link untouched when the caller supplies no resolver', () => {
      render(<MarkdownView content={'[Release rules](./project_release.md)'} />);
      expect(screen.getByRole('link', { name: 'Release rules' })).toHaveAttribute('href', './project_release.md');
    });
  });
});
