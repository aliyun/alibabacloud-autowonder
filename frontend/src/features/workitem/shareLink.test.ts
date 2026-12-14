import { describe, it, expect } from 'vitest';
import { buildWorkitemShareText } from './shareLink';

describe('buildWorkitemShareText', () => {
  it('renders the url followed by the title in book brackets', () => {
    expect(buildWorkitemShareText(
      'https://community.example',
      54843,
      'feat(platform): implement ChatGPT-grade Chief Of Staff platform assistant conversation',
    )).toBe('https://community.example/workitems/54843 《feat(platform): implement ChatGPT-grade Chief Of Staff platform assistant conversation》');
  });

  it('keeps a private deployment endpoint as-is', () => {
    expect(buildWorkitemShareText('http://localhost:7001', 1, 'Local work item'))
      .toBe('http://localhost:7001/workitems/1 《Local work item》');
  });

  it('accepts a string id from the router without quoting it', () => {
    expect(buildWorkitemShareText('https://aw.example.com', '54863', 'Title'))
      .toBe('https://aw.example.com/workitems/54863 《Title》');
  });

  it('stays on one line so IM clients linkify the url', () => {
    const text = buildWorkitemShareText('https://aw.example.com', 7, 'Title with / and : symbols');

    expect(text).not.toContain('\n');
    expect(text.startsWith('https://aw.example.com/workitems/7 ')).toBe(true);
  });
});
