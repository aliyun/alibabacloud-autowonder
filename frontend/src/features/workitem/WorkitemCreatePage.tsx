import { PageBackButton } from '@/shared/ui/PageBackButton';
import { Form, Button, message } from 'antd';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreateWorkitem } from './hooks';
import { uploadRequirementDocuments } from './api';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/shared/i18n';
import { useLocalizedValidation } from '@/shared/i18n/useLocalizedValidation';
import { useWorkitemDuplicateCheck } from './useWorkitemDuplicateCheck';
import { DuplicateWorkitemsModal } from './components/DuplicateWorkitemsModal';
import { WORKITEM_CREATE_INITIAL_VALUES, WorkitemCreateFields } from './components/WorkitemCreateFields';
import './WorkitemCreatePage.css';

export function WorkitemCreatePage() {
  const { t } = useTranslation('workitem');
  const navigate = useNavigate();
  const [form] = Form.useForm();
  useLocalizedValidation(form);
  const createMut = useCreateWorkitem();
  const accessCommand = useAccessCommand();
  const titleValue = Form.useWatch<string>('title', form) ?? '';
  const duplicateCheck = useWorkitemDuplicateCheck({ title: titleValue });
  const [attachments, setAttachments] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // Attachment upload happens after creation succeeds; by then the button is no longer in the creating state, so duplicate submits must be blocked separately.
  const submitLock = useRef(false);

  const handleSubmit = (values: {
    workType: string;
    title: string;
    contentMd: string;
    priority: number;
  }) => {
    // Invalidate this pre-check immediately after submit: late results only go through system notifications and no longer interrupt the creation flow.
    duplicateCheck.markSubmitted();
    accessCommand('READ_WRITE', t('actions.create'), async () => {
      if (submitLock.current) return;
      submitLock.current = true;
      setSubmitting(true);
      try {
        const wi = await createMut.mutateAsync({
          workType: values.workType,
          title: values.title,
          contentMd: values.contentMd,
          priority: values.priority,
        });
        if (attachments.length > 0) {
          try {
            await uploadRequirementDocuments(wi.id, attachments);
          } catch {
            // The work item is already created; do not stay on the create page and submit again. Attachments can be re-uploaded on the detail page.
            message.error(i18n.t('workitem:create.attachmentsUploadFailed'));
            navigate(`/workitems/${wi.id}`);
            return;
          }
        }
        message.success(i18n.t('workitem:messages.created'));
        navigate(`/workitems/${wi.id}`);
      } catch {
        submitLock.current = false;
        setSubmitting(false);
        duplicateCheck.resetSubmission();
        return; // create failed; interceptor already showed the error, stay on form to retry
      }
    });
  };

  return (
    <>
      <div className="aw-form-head">
        <PageBackButton to="/workitems" label={t('create.back')} />
        <span className="aw-form-title">{t('create.title')}</span>
      </div>
      <Form form={form} className="aw-create-form" layout="vertical" onFinish={handleSubmit} initialValues={WORKITEM_CREATE_INITIAL_VALUES}>
        <WorkitemCreateFields
          titleHandlers={duplicateCheck.titleHandlers}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
        />
      </Form>
      {/* Narrow the form column to 600px and move the footer out of the Form so the divider reaches the right edge of the content area; buttons stay left-aligned with the field column */}
      <div className="aw-form-foot">
        <Button
          type="primary"
          loading={createMut.isPending || submitting}
          onClick={() => form.submit()}
        >
          {t('create.submit')}
        </Button>
        <Button onClick={() => navigate('/workitems')}>{t('create.cancel')}</Button>
      </div>
      <DuplicateWorkitemsModal
        open={duplicateCheck.modal.open}
        matches={duplicateCheck.modal.matches}
        truncated={duplicateCheck.modal.truncated}
        partial={duplicateCheck.modal.partial}
        onDismiss={duplicateCheck.dismiss}
      />
    </>
  );
}
