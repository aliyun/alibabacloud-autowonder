import { Form, Input, Select, message } from 'antd';
import { useState } from 'react';
import type { ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { filesFromClipboard, pastedFileForUpload } from '@/shared/lib/documentUpload';
import { priorityMap, workTypeMap } from '../constants';
import { appendCreateAttachments, WorkitemCreateAttachments } from './WorkitemCreateAttachments';
import './createFields.css';

const { TextArea } = Input;

export interface WorkitemTitleHandlers {
  onBlur: () => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
}

interface WorkitemCreateFieldsProps {
  /** page=create page (type→title→description→attachments→priority, prototype 11); modal=create modal (title→type+priority→description→attachments, prototype 36). */
  variant?: 'page' | 'modal';
  /** Input event for the title duplicate pre-check; the page and the workbench create modal each hold their own hook instance. */
  titleHandlers?: WorkitemTitleHandlers;
  /** Attachments pending creation; uploaded with the work item on submit as requirement and design attachments. */
  attachments: File[];
  onAttachmentsChange: (files: File[]) => void;
}

/** Basic fields for creating a work item, shared by the create page and the workbench modal, keeping the original validation and defaults. */
export function WorkitemCreateFields({
  variant = 'page',
  titleHandlers,
  attachments,
  onAttachmentsChange,
}: WorkitemCreateFieldsProps) {
  const { t } = useTranslation('workitem');
  const [attachError, setAttachError] = useState<string | null>(null);
  const addFiles = (incoming: File[]) => {
    const selection = appendCreateAttachments(attachments, incoming);
    if (selection.error) {
      message.error(selection.error);
      setAttachError(selection.error);
      return;
    }
    setAttachError(null);
    onAttachmentsChange(selection.files);
  };
  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = filesFromClipboard(event.clipboardData);
    if (pasted.length === 0) return;
    // When the clipboard also carries text, paste the text as usual and only extract images/files from it.
    if (!event.clipboardData.getData('text/plain')) event.preventDefault();
    addFiles(pasted.map((file) => pastedFileForUpload(file)));
  };
  const typeField = (
    <Form.Item name="workType" label={t('fields.type')} rules={[{ required: true }]}>
      <Select
        options={Object.entries(workTypeMap).map(([value, meta]) => ({ value, label: meta.label }))}
      />
    </Form.Item>
  );
  const titleField = (
    <Form.Item name="title" label={t('fields.title')} rules={[{ required: true, message: t('create.titleRequired') }]}>
      <Input
        placeholder={t('create.titlePlaceholder')}
        maxLength={200}
        onBlur={titleHandlers?.onBlur}
        onCompositionStart={titleHandlers?.onCompositionStart}
        onCompositionEnd={titleHandlers?.onCompositionEnd}
      />
    </Form.Item>
  );
  const descriptionField = (
    <Form.Item name="contentMd" label={t('fields.description')} rules={[{ required: true, message: t('create.descriptionRequired') }]}>
      <TextArea rows={6} placeholder={t('create.descriptionPlaceholder')} onPaste={handlePaste} />
    </Form.Item>
  );
  const attachField = (
    <WorkitemCreateAttachments
      files={attachments}
      error={attachError}
      onAdd={addFiles}
      onRemove={(index) => {
        setAttachError(null);
        onAttachmentsChange(attachments.filter((_, itemIndex) => itemIndex !== index));
      }}
    />
  );
  const priorityField = (
    <Form.Item name="priority" label={t('fields.priority')}>
      <Select
        options={[0, 1, 2, 3].map(value => ({ value, label: t('priority.option', { priority: value, label: priorityMap[value].label }) }))}
      />
    </Form.Item>
  );
  if (variant === 'modal') {
    return (
      <>
        {titleField}
        <div className="aw-create-row">{typeField}{priorityField}</div>
        {descriptionField}
        {attachField}
      </>
    );
  }
  return (
    <>
      {typeField}
      {titleField}
      {descriptionField}
      {attachField}
      {priorityField}
    </>
  );
}

/** Form initial values consistent with the create page: REQ / priority 2. */
export const WORKITEM_CREATE_INITIAL_VALUES = { workType: 'REQ', priority: 2 };
