import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import {
  DOCUMENT_ACCEPT_ATTRIBUTE,
  DOCUMENT_MAX_DOCUMENTS,
  validateDocumentSelection,
} from '@/shared/lib/documentUpload';

export interface CreateAttachmentSelection {
  files: File[];
  error?: string;
}

/** New work item attachments reuse the requirement document's quota and duplicate-name rules; paste and file selection go through the same validation. */
export function appendCreateAttachments(
  current: File[],
  incoming: File[],
): CreateAttachmentSelection {
  if (incoming.length === 0) return { files: current };
  const verdict = validateDocumentSelection(incoming, {
    existingCount: current.length,
    existingNames: current.map((file) => file.name),
    existingTotalBytes: current.reduce((total, file) => total + file.size, 0),
  });
  if (!verdict.ok) return { files: current, error: verdict.message };
  return { files: [...current, ...incoming] };
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function isVisualFile(name: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(name);
}

function FileChip({ file, disabled, onRemove }: { file: File; disabled: boolean; onRemove: () => void }) {
  const { t } = useTranslation('workitem');
  const [previewUrl, setPreviewUrl] = useState<string>();
  useEffect(() => {
    if (!isVisualFile(file.name)) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <span className="aw-file-chip">
      {previewUrl
        ? <img className="aw-chip-thumb" src={previewUrl} alt={file.name} />
        : <AwStrokeIcon name="file" size={12} className="aw-chip-ic" />}
      <span className="aw-chip-name" title={file.name}>{file.name}</span>
      <span className="aw-chip-size">{formatBytes(file.size)}</span>
      <button
        type="button"
        className="aw-chip-remove"
        disabled={disabled}
        aria-label={t('comment.removeAttachment', { name: file.name })}
        onClick={onRemove}
      >
        <AwStrokeIcon name="x" size={11} />
      </button>
    </span>
  );
}

interface WorkitemCreateAttachmentsProps {
  files: File[];
  disabled?: boolean;
  /** On validation failure, replace the quota hint in place with red text; no file is appended and the current selection stays unchanged. */
  error?: string | null;
  onAdd: (files: File[]) => void;
  onRemove: (index: number) => void;
}

/** Attachment field shared by the create page and the workbench modal: button + count + hint + compact chips in a wrapping horizontal row. */
export function WorkitemCreateAttachments({
  files,
  disabled = false,
  error = null,
  onAdd,
  onRemove,
}: WorkitemCreateAttachmentsProps) {
  const { t } = useTranslation('workitem');
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="aw-create-attach" data-testid="workitem-create-attachments">
      <div className="aw-create-attach-label">
        {t('create.attachLabel')}
        <span className="aw-optional-tag">{t('create.optional')}</span>
      </div>
      <div className="aw-create-attach-tools">
        <Button
          size="small"
          icon={<AwStrokeIcon name="upload" size={12} />}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          {t('create.attachFiles')}
        </Button>
        {files.length > 0 ? (
          <span className="aw-create-attach-count">
            {t('create.attachmentCount', { count: files.length, max: DOCUMENT_MAX_DOCUMENTS })}
          </span>
        ) : null}
      </div>
      {error
        ? <div className="aw-create-attach-err" role="alert">{error}</div>
        : <div className="aw-create-attach-hint">{t('create.attachmentHint')}</div>}
      {files.length > 0 ? (
        <div className="aw-create-attach-files">
          {files.map((file, index) => (
            <FileChip
              key={`${file.name}-${index}`}
              file={file}
              disabled={disabled}
              onRemove={() => onRemove(index)}
            />
          ))}
        </div>
      ) : null}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOCUMENT_ACCEPT_ATTRIBUTE}
        hidden
        style={{ display: 'none' }}
        disabled={disabled}
        aria-label={t('create.attachFiles')}
        data-testid="workitem-create-file-input"
        onChange={(event) => {
          const selected = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (selected.length > 0) onAdd(selected);
        }}
      />
    </div>
  );
}