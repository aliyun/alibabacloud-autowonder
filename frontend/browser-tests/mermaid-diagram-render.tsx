import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocaleProvider } from '../src/shared/i18n/LocaleProvider';
import { AppearanceProvider } from '../src/shared/theme/AppearanceProvider';
import { MarkdownView } from '../src/shared/ui/MarkdownView';
import { WorkitemContent } from '../src/features/workitem/components/WorkitemContent';
import { ArtifactPreviewModal } from '../src/features/workitem/components/ArtifactPreviewModal';
import type { Artifact } from '../src/shared/types/workitem';

// Mermaid diagram browser fixture: verifies in a real browser that the work item body (WorkitemContent) and
// the requirement document preview (ArtifactPreviewModal → FilePreview → MarkdownView) render mermaid fences
// as SVG, rather than being limited to shared-layer jsdom assertions.
// The attachment preview's /api/artifacts/5001/{preview,download} is route-stubbed by run.cjs; the mock does not replace a real deployment environment.
const fence = (source: string, marker = '```') => `${marker}mermaid\n${source}\n${marker}`;

const FLOWCHART = 'flowchart TD\n  A["Submit requirement"] --> B["View diagram"]';
const SEQUENCE = 'sequenceDiagram\n  participant Client\n  participant Server\n  Client->>Server: Request diagram\n  Server-->>Client: Return SVG';
const MINDMAP = 'mindmap\n  root((Work item delivery))\n    Requirement analysis\n    Code implementation';
const STATE = 'stateDiagram-v2\n  [*] --> Pending\n  Pending --> Completed\n  Completed --> [*]';
const CLASS = 'classDiagram\n  class Workitem {\n    +long id\n    +render()\n  }';
const ER = 'erDiagram\n  WORK_ITEM ||--o{ ARTIFACT : contains\n  WORK_ITEM {\n    long id\n  }\n  ARTIFACT {\n    long id\n  }';
const INVALID = 'definitely-not-a-diagram\n  ???';

function buildBody(firstNode: string) {
  return [
    '## Diagram acceptance (mock body)',
    fence(FLOWCHART.replace('Submit requirement', firstNode)),
    fence(SEQUENCE),
    fence(MINDMAP),
    fence(STATE),
    fence(CLASS),
    fence(ER),
    '```text',
    'flowchart TD',
    '  A-->B',
    '```',
    '```js',
    'const answer = 42;',
    '```',
    'Inline code: `inline-code`',
    '',
    fence(INVALID),
  ].join('\n\n');
}

function buildAttachment() {
  return [
    '# Requirement document (mock)',
    fence(FLOWCHART),
    fence(SEQUENCE),
    fence(MINDMAP),
    fence(STATE),
    fence(CLASS),
    fence(ER),
  ].join('\n\n');
}

const misc = [
  '| Diagram | Status |',
  '| --- | --- |',
  '| flowchart | Done |',
  '',
  '- [x] Accepted',
  '- [ ] Pending acceptance',
  '',
  'Link: [Docs](https://example.com/doc)',
  '',
  'Mention: @Taofei',
  '',
  'Inline code: `inline-code`',
].join('\n');

const attachment: Artifact = {
  id: 5001,
  workitemId: 0,
  dispatchId: null,
  name: 'requirements.md',
  type: 'REQUIREMENT',
  size: buildAttachment().length,
  gmtCreate: '2026-01-01T00:00:00Z',
};

function App() {
  const [updated, setUpdated] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const body = useMemo(() => buildBody(updated ? 'Submit requirement (updated)' : 'Submit requirement'), [updated]);
  return (
    <AppearanceProvider accent="#1677ff">
      <div data-testid="workitem-mock-fixture" style={{ maxWidth: 860, padding: 16 }}>
        <WorkitemContent title="Mermaid work item body (mock)" contentMd={body} readOnly />
      </div>
      <div data-testid="mermaid-markdown-fixture" style={{ maxWidth: 860, padding: 16 }}>
        <MarkdownView content={misc} mentionNames={['Taofei']} />
      </div>
      <div style={{ display: 'flex', gap: 12, padding: 16 }}>
        <button data-testid="toggle-body" onClick={() => setUpdated(value => !value)}>Toggle body diagram</button>
        <button data-testid="toggle-preview" onClick={() => setPreviewOpen(value => !value)}>
          {previewOpen ? 'Close attachment preview' : 'Open attachment preview'}
        </button>
      </div>
      <ArtifactPreviewModal open={previewOpen} artifact={attachment} onClose={() => setPreviewOpen(false)} />
    </AppearanceProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <App />
  </LocaleProvider>,
);
