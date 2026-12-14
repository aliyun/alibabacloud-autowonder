import { render, screen } from '@testing-library/react';
import { Modal } from 'antd';

it('keeps modal names distinct when a hidden preview is mounted before a confirmation', () => {
  const dialogs = (message: string) => (
    <>
      <Modal title="Artifact preview" open={false} forceRender><p>Preview content</p></Modal>
      <Modal title="Delete work item" open><p>{message}</p></Modal>
    </>
  );
  const { rerender } = render(dialogs('Confirm deletion'));
  const confirmation = screen.getByRole('dialog', { name: 'Delete work item' });
  const titleId = confirmation.getAttribute('aria-labelledby');
  expect(titleId).toBeTruthy();
  expect(Array.from(document.querySelectorAll('[id]')).filter(node => node.id === titleId)).toHaveLength(1);
  vi.restoreAllMocks();
  rerender(dialogs('Deleting'));
  expect(screen.getByRole('dialog', { name: 'Delete work item' })).toHaveAttribute('aria-labelledby', titleId);
});
