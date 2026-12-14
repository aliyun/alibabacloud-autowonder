import { screen, waitFor, act } from '@testing-library/react';
import { expect } from 'vitest';
import type { Editor } from '@tiptap/core';

/** Test helper: drives the DingTalk-style Markdown editor (replaces the old TextArea fireEvent.change/keyDown).
 *  The mirror textarea only carries placeholder/value/disabled assertion semantics and no longer writes back to the editor;
 *  content writes and keystrokes go through the real editor DOM. */

export function getComposerEditor(): Editor {
  const root = screen.getByTestId('clarification-composer-input') as HTMLElement & {
    __composerEditor?: Editor;
  };
  const editor = root.__composerEditor;
  if (!editor) throw new Error('composer editor not mounted');
  return editor;
}

/** Write a full Markdown block (goes through the normal onUpdate chain; React state and the mirror update in sync). */
export async function typeComposer(value: string) {
  const editor = getComposerEditor();
  await act(async () => {
    editor.commands.setContent(value, true);
  });
}

/** Dispatch a key event on the editor DOM (Enter/Shift+Enter etc., going through the onKeyDownCapture send guard). */
export function pressComposerKey(init: { key: string; shiftKey?: boolean; isComposing?: boolean }) {
  const pm = document.querySelector('.ProseMirror') as HTMLElement;
  if (!pm) throw new Error('.ProseMirror not mounted');
  pm.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: init.key,
      bubbles: true,
      cancelable: true,
      shiftKey: init.shiftKey,
    }),
  );
}

/** Wait until the Markdown editor is mounted (used before focus assertions). */
export async function findComposerMirror(): Promise<HTMLTextAreaElement> {
  return await screen.findByPlaceholderText('Enter a message...') as HTMLTextAreaElement;
}

/** Whether the editor contenteditable holds focus. */
export async function waitForComposerFocus(opts: { focused: boolean }) {
  await waitFor(() => {
    const pm = document.querySelector('.ProseMirror') as HTMLElement | null;
    expect(pm).not.toBeNull();
    const hasFocus = pm?.hasAttribute('tabindex')
      ? document.activeElement === pm || pm?.contains(document.activeElement)
      : pm?.contains(document.activeElement);
    expect(Boolean(hasFocus)).toBe(opts.focused);
  });
}
