import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { LocaleProvider } from '../src/shared/i18n/LocaleProvider';
import { MarkdownView } from '../src/shared/ui/MarkdownView';
import { WorkitemContent } from '../src/features/workitem/components/WorkitemContent';
import { UnifiedTimeline } from '../src/features/workitem/components/UnifiedTimeline';
import type { TimelineItem } from '../src/shared/types/workitem';

// MarkdownView link and image browser fixture: verifies in a real browser the
// target=_blank / rel=noopener noreferrer attributes of five link kinds and real click-to-new-tab behavior.
// No backend/DB: shared components + a mock work item page (comment thread and body).
// Per human instruction (comment 144859), mock work item data carries the AC2/AC3 self-acceptance:
// the comment card (MR link + bare URL modeled on #55853) and the body are each really clicked to verify a new tab opens and the original page stays.
const content = [
  'Explicit link: [Docs](https://example.com/doc)',
  '',
  'Bare URL: https://example.com/bare',
  '',
  'Relative link: [Relative](/some/relative/path)',
  '',
  'Email link: [Email](mailto:someone@example.com)',
  '',
  'Raw HTML: <a href="https://example.com/raw" target="_blank">Raw</a>',
  '',
  'URLs in code are not links: `https://example.com/code`',
  '',
  '```',
  'https://example.com/fence',
  '```',
].join('\n');

const workitemBodyMd = [
  'Body description: [Body docs](https://example.com/body)',
  '',
  'Body bare URL: https://example.com/body-bare',
  '',
  '<article><p><img src="https://workitems.example.test/v2/api/workitem/adapter/file/url?fileIdentifier=fixture%2Fone.png" alt="Namespace screenshot 1" width="1600" height="800" onerror="window.markdownImageUnsafe=true" /></p><p><img src="https://workitems.example.test/v2/api/workitem/adapter/file/url?fileIdentifier=fixture%2Ftwo.png" alt="Namespace screenshot 2" width="1600" height="800" /></p></article>',
].join('\n');

const commentItem: TimelineItem = {
  id: 9001,
  type: 'comment',
  authorId: 10000,
  authorName: 'Taofei',
  authorType: 'HUMAN',
  isAgent: false,
  content: [
    'Delivery complete: [MR !973](https://example.com/mr/973)',
    '',
    'Deployment notes: https://example.com/comment-bare',
    '',
    '![Comment screenshot](https://example.com/comment-image.png)',
  ].join('\n'),
  gmtCreate: new Date().toISOString(),
};

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
        <div data-testid="markdown-links-fixture">
          <MarkdownView content={content} />
        </div>
        <div data-testid="workitem-mock-fixture" style={{ marginTop: 24, maxWidth: 860 }}>
          <WorkitemContent title="Work item title (mock)" contentMd={workitemBodyMd} readOnly />
          <UnifiedTimeline items={[commentItem]} />
        </div>
      </MemoryRouter>
    </QueryClientProvider>
  </LocaleProvider>,
);
