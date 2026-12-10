import { describe, expect, it } from 'vitest';
import { markdownToPlainText } from './markdownToPlainText';

describe('markdownToPlainText', () => {
  it('returns empty string for empty or whitespace-only content', () => {
    expect(markdownToPlainText('')).toBe('');
    expect(markdownToPlainText('   \n\t ')).toBe('');
  });

  it('keeps headings, paragraphs and inline emphasis readable', () => {
    const text = markdownToPlainText('# Title\n\nA paragraph with **emphasis**, containing a [link](https://example.com/doc).');

    expect(text).toContain('Title');
    expect(text).toContain('A paragraph with emphasis, containing a link.');
    expect(text).not.toContain('**');
    expect(text).not.toContain('[');
    expect(text).not.toContain('https://example.com/doc');
  });

  it('renders unordered and ordered lists as readable lines', () => {
    const text = markdownToPlainText('- A\n- B\n\n1. One\n2. Two');

    expect(text).toContain('- A');
    expect(text).toContain('- B');
    expect(text).toContain('1. One');
    expect(text).toContain('2. Two');
  });

  it('keeps fenced code text readable', () => {
    const text = markdownToPlainText('```ts\nconst a = 1;\n```');

    expect(text).toContain('const a = 1;');
  });

  it('keeps table cells readable', () => {
    const text = markdownToPlainText('| Name | Value |\n| --- | --- |\n| a | 1 |');

    expect(text).toContain('Name | Value');
    expect(text).toContain('a | 1');
  });

  it('extracts text from raw html wrappers', () => {
    const text = markdownToPlainText(
      '<article><p style="text-align:left">Resource use-case link: <a href="https://x.example">link text</a></p></article>',
    );

    expect(text).toContain('Resource use-case link:');
    expect(text).toContain('link text');
    expect(text).not.toContain('<p');
    expect(text).not.toContain('https://x.example');
  });
});
