import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryTopicEditor } from './MemoryTopicEditor';
import type { MemoryOwner } from './api';

const squad: MemoryOwner = { scope: 'SQUAD', ownerRef: 12, name: 'Community release squad', squadNames: [], canCreate: true };

describe('MemoryTopicEditor', () => {
  it('submits semantic scope and content without requiring a file path', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(<MemoryTopicEditor open owners={[squad]} initialOwner={squad} saving={false} onCancel={() => {}} onSave={save} />);
    await userEvent.type(screen.getByLabelText('Title'), 'Release conventions');
    await userEvent.type(screen.getByLabelText('When to use'), 'When syncing to the community');
    await userEvent.type(screen.getByLabelText('Body (Markdown)'), 'Preserve upstream feature semantics');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [owner, topic] = save.mock.calls[0];
    expect(owner.scope).toBe('SQUAD'); expect(owner.ownerRef).toBe(12);
    expect(topic).toMatchObject({ type: 'reference', title: 'Release conventions', description: 'When syncing to the community', contentMd: 'Preserve upstream feature semantics' });
    expect(topic.path).toBeUndefined(); expect(topic.idempotencyKey).toBeTruthy();
  });

  it('directory refresh does not erase in-progress human edits', async () => {
    const props = { open: true, owners: [squad], initialOwner: squad, saving: false, onCancel: () => {}, onSave: vi.fn() };
    const { rerender } = render(<MemoryTopicEditor {...props} />);
    await userEvent.type(screen.getByLabelText('Title'), 'Unsaved title');
    rerender(<MemoryTopicEditor {...props} owners={[{ ...squad }]} initialOwner={{ ...squad }} />);
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved title');
  });
});
