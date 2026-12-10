import { useEffect, useImperativeHandle, useRef } from 'react';
import { Editor, InputRule } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Markdown } from 'tiptap-markdown';
import {
  documentsFromDataTransfer,
  filesFromClipboard,
  pastedFileForUpload,
} from '@/shared/lib/documentUpload';
import { shouldSendOnKey, type SendMode } from './sendMode';
import './markdownComposer.css';

export interface MarkdownComposerHandle {
  focus: (options?: { preventScroll?: boolean }) => void;
  editor: Editor | null;
}

interface MarkdownComposerProps {
  /** Markdown source text (controlled). Internal edits → flow back via onChange; external assignment (prefill/clear) → synced into the editor. */
  value: string;
  onChange: (markdown: string) => void;
  /** Triggers send per the current send-mode preference; whether it actually sends is guarded by the parent (replying/loading, etc.). */
  onSendKey: () => void;
  /** Pasted/dropped files are handed to the parent for upload; clipboard images are first renamed to avoid duplicate names. */
  onFiles?: (files: File[], info?: { containsDirectory?: boolean }) => void;
  sendMode: SendMode;
  disabled?: boolean;
  placeholder?: string;
  /** null = auto height (starts at minRows height, scrolls capped at maxHeight); number = manually fixed height. */
  height: number | null;
  minHeight?: number;
  maxHeight?: number;
  handleRef?: React.MutableRefObject<MarkdownComposerHandle | null>;
}

/** Exposes the instance on the editor container; tests use it to drive content and assert without simulating real keystrokes. */
function useExposeEditor(rootRef: React.RefObject<HTMLDivElement | null>, editor: Editor | null) {
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    (el as HTMLDivElement & { __composerEditor?: Editor | null }).__composerEditor = editor;
  }, [rootRef, editor]);
}

/**
 * A DingTalk-doc-style Markdown "type-and-render" editor: typing `# `/`* `/`> `/``` etc.
 * instantly converts to the corresponding block element; inline syntax like `**bold**` and `` `code` `` takes effect when the closing marker is typed;
 * pasted Markdown text is parsed the same way. The document model and the Markdown string sync bidirectionally
 * (tiptap-markdown); what gets sent is still pure Markdown source text.
 *
 * The send key follows the existing preference (sendMode):
 * - shift-enter: Enter inserts a newline (continues lists and other structures), Shift+Enter sends;
 * - enter: Enter sends, Shift+Enter inserts a newline; when the cursor is inside a list item, Enter keeps its default behavior
 *   (continue/exit the list) — use the send button to send then.
 * During IME composition (isComposing), a key is never treated as send.
 */
export function MarkdownComposer({
  value,
  onChange,
  onSendKey,
  onFiles,
  sendMode,
  disabled = false,
  placeholder = '',
  height,
  minHeight = 132,
  maxHeight,
  handleRef,
}: MarkdownComposerProps) {
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  const rootRef = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef<string>('');
  const editorRef = useRef<Editor | null>(null);
  const sendModeRef = useRef(sendMode);
  sendModeRef.current = sendMode;
  // The editor is created only once; paste/drop callbacks must go through refs to see the latest parent closure.
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({ placeholder: () => placeholderRef.current }),
      Table.configure({ resizable: false }),
      TableRow,
      TableCell,
      TableHeader,
      Link.extend({
        addInputRules() {
          return [new InputRule({
            find: /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/,
            handler: ({ state, range, match }) => {
              state.tr.replaceWith(range.from, range.to,
                state.schema.text(match[1], [this.type.create({ href: match[2] })]));
            },
          })];
        },
      }).configure({ openOnClick: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown.configure({
        html: false,
        linkify: true,
        breaks: false,
        transformPastedText: true,
        transformCopiedText: false,
      }),
    ],
    content: value,
    editable: !disabled,
    editorProps: {
      handlePaste: (_view, event) => {
        if (disabledRef.current) return false;
        const files = filesFromClipboard(event.clipboardData);
        if (files.length === 0) return false;
        onFilesRef.current?.(files.map((file) => pastedFileForUpload(file)));
        // When the clipboard also carries text, insert the text as usual; pure file pastes are already extracted, so block the editor from inserting empty content.
        return !event.clipboardData?.getData('text/plain');
      },
      handleDrop: (_view, event, _slice, moved) => {
        if (disabledRef.current || moved) return false;
        if (!event.dataTransfer) return false;
        const { files, containsDirectory } = documentsFromDataTransfer(event.dataTransfer);
        if (!containsDirectory && files.length === 0) return false;
        onFilesRef.current?.(files, { containsDirectory });
        return true;
      },
    },
    onUpdate: ({ editor: current, transaction }) => {
      // setEditable's dispatch carries no preventUpdate: toggling disabled (replying/creating) fires
      // one update with the old content, writing the just-externally-cleared draft back into state. Skip such "non-content-change" transactions.
      if (transaction.getMeta('preventUpdate') || !current.isEditable) return;
      const md = current.storage.markdown.getMarkdown();
      lastEmittedRef.current = md;
      onChange(md);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta('preventUpdate', true));
  }, [editor, placeholder]);

  // External assignment sync: write back only when markdown differs from the editor's current serialization,
  // avoiding cursor resets caused by typing echo (onChange → value prop).
  useEffect(() => {
    if (!editor) return;
    // value is exactly what the editor just emitted (lastEmitted): this re-render comes from the onUpdate echo,
    // not an external assignment. Even if getMarkdown() and value momentarily disagree (serialization timing),
    // never write the editor back to the old value — that would form a write-back loop with onUpdate and revive the just-cleared input.
    if (value === lastEmittedRef.current) return;
    if (value === editor.storage.markdown.getMarkdown()) return;
    // setContent does not trigger onUpdate (emitUpdate=false), so lastEmitted does not advance on its own;
    // if external assignments are not recorded, the post-send clear (value back to the previous external value '')
    // would be mistaken for an echo by the first check and skipped, leaving the prefilled hint stuck in the editor — neither sent nor gone.
    lastEmittedRef.current = value;
    editor.commands.setContent(value, false);
  }, [editor, value]);

  editorRef.current = editor ?? null;

  useImperativeHandle(handleRef, () => ({
    focus: (options?: { preventScroll?: boolean }) => {
      const view = editor?.view;
      if (!view) return;
      view.focus();
      if (!options?.preventScroll && typeof view.dom.scrollIntoView === 'function') {
        view.dom.scrollIntoView({ block: 'nearest' });
      }
    },
    editor: editor ?? null,
  }), [editor]);

  useExposeEditor(rootRef, editor);

  const sendGuard = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    // In enter-to-send mode, when the cursor is inside a list item, Enter keeps the "continue/exit list" editing behavior
    if (sendModeRef.current === 'enter' && e.key === 'Enter' && !e.shiftKey
        && selectionInListItem(editor)) {
      return;
    }
    if (!shouldSendOnKey(sendModeRef.current, e)) return;
    e.preventDefault();
    e.stopPropagation();
    onSendKey();
  };

  return (
    <div
      ref={rootRef}
      data-testid="clarification-composer-input"
      data-disabled={disabled ? 'true' : 'false'}
      className={`aw-markdown-composer${disabled ? ' is-disabled' : ''}`}
      onClick={(event) => {
        if (!disabled && !(event.target as HTMLElement).closest('.ProseMirror')) {
          editor?.view.focus();
        }
      }}
      // Intercept the send key in the capture phase, ahead of the ProseMirror keymap
      onKeyDownCapture={sendGuard}
      style={height == null
        ? { minHeight, maxHeight: maxHeight ?? undefined, overflowY: 'auto' }
        : { height, overflowY: 'auto' }}
    >
      {/* Hidden mirror textarea: only carries placeholder/value/disabled semantics for test assertions
          (findByPlaceholderText / toHaveValue / toBeDisabled / fireEvent.change),
          and doubles as an accessibility and form-semantics fallback. Not focusable, takes no layout. */}
      <textarea
        data-testid="clarification-composer-mirror"
        aria-hidden="true"
        tabIndex={-1}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        readOnly
        style={{
          position: 'absolute', width: 1, height: 1,
          padding: 0, border: 0, margin: 0,
          overflow: 'hidden', clip: 'rect(0 0 0 0)', clipPath: 'inset(50%)',
          whiteSpace: 'nowrap', opacity: 0,
        }}
      />
      <EditorContent editor={editor} />
    </div>
  );
}

function selectionInListItem(editor: Editor | null): boolean {
  if (!editor) return false;
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'listItem') return true;
  }
  return false;
}
