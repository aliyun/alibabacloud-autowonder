import { Button, Modal } from 'antd';
import { useTranslation } from 'react-i18next';
import type { WorkspaceInfo } from '@/shared/types/common';

interface WorkspaceBackgroundModalProps {
  workspace: WorkspaceInfo | null;
  onClose: () => void;
  onEdit: (workspace: WorkspaceInfo) => void;
}

export function WorkspaceBackgroundModal({ workspace, onClose, onEdit }: WorkspaceBackgroundModalProps) {
  const { t } = useTranslation('auth');
  return <Modal
    className="ws-modal ws-background-modal" width={520} centered styles={{ mask: { backgroundColor: 'rgba(0,0,0,.45)' } }}
    // The prototype uses a native dialog and does not return focus to the "Background" trigger button after closing; antd's default focus restoration leaves a :focus-visible blue outline.
    focusTriggerAfterClose={false}
    title={workspace?.name ?? ''}
    open={workspace !== null} onCancel={onClose} destroyOnHidden
    footer={<>
      <Button onClick={onClose}>{t('action.close')}</Button>
      {workspace?.canManage === true && <Button type="primary" onClick={() => { onClose(); onEdit(workspace); }}>{t('action.edit')}</Button>}
    </>}
  >
    <p className="ws-background-description">{workspace?.description || t('workspace.noDescription')}</p>
    <h3 className="ws-background-label">{t('workspace.backgroundShort')}</h3>
    <div className="ws-background-text">{workspace?.background || t('workspace.emptyBackground')}</div>
  </Modal>;
}
