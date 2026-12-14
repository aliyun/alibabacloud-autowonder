import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Modal } from 'antd';

interface ClarifyReminderModalProps {
  open: boolean;
  /** "Continue to clarification": navigate to this work item's AI requirement clarification. rememberChoice is the checked state of "Remember my choice and do not remind me again". */
  onConfirm: (rememberChoice: boolean) => void;
  /** "Skip": close the reminder and continue the original start-delivery flow. rememberChoice is the checked state of "Remember my choice and do not remind me again". */
  onSkip: (rememberChoice: boolean) => void;
  /** Close icon / mask / Esc: only closes the reminder, does not enter the start-delivery flow. */
  onClose: () => void;
}

/**
 * Requirement clarification prompt before "Start delivery" (work item 53315), with a "do not remind me again" noise-reduction option (work item 54819).
 *
 * Skip and close are two different paths: the close icon only means "I'm not deciding yet",
 * and should not incidentally open the start-delivery modal, so the footer uses custom buttons instead of okText/cancelText.
 * Likewise, the checked state is handed to the parent for persistence only on skip or continue-to-clarification; the close icon does not carry it away.
 */
export function ClarifyReminderModal({ open, onConfirm, onSkip, onClose }: ClarifyReminderModalProps) {
  const { t } = useTranslation('workitem');
  const [rememberChoice, setRememberChoice] = useState(false);

  // Reset to unchecked every time it pops up again: when the user last exited via the close icon the preference was not persisted,
  // and keeping the checked state would make the user think it had been remembered.
  useEffect(() => {
    if (open) setRememberChoice(false);
  }, [open]);

  return (
    <Modal
      title={t('clarifyReminder.title')}
      open={open}
      onCancel={onClose}
      destroyOnHidden
      footer={[
        <Button key="skip" onClick={() => onSkip(rememberChoice)}>
          {t('clarifyReminder.skip')}
        </Button>,
        <Button key="confirm" type="primary" onClick={() => onConfirm(rememberChoice)}>
          {t('clarifyReminder.confirm')}
        </Button>,
      ]}
    >
      {t('clarifyReminder.description')}
      <Checkbox
        checked={rememberChoice}
        onChange={(event) => setRememberChoice(event.target.checked)}
        style={{ display: 'flex', alignItems: 'center', marginTop: 16 }}
      >
        {t('clarifyReminder.remember')}
      </Checkbox>
    </Modal>
  );
}
