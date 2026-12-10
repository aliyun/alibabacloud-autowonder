import { Button, Modal, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSystemLabel } from '@/shared/i18n/systemLabels';
import type { DuplicateMatch } from '../api';

const { Link, Text } = Typography;
/** The same-intent value of the backend matchType; hoisted to module scope so a purely technical constant does not appear in the JSX text check. */
const SAME_INTENT_MATCH = 'SAME_INTENT';

export interface DuplicateWorkitemsModalProps {
  open: boolean;
  matches: DuplicateMatch[];
  truncated?: boolean;
  partial?: boolean;
  onDismiss: () => void;
}

/**
 * Duplicate work item reminder: lists title, ID, status and link; links open in a new tab, and dismissing does not clear the input.
 */
export function DuplicateWorkitemsModal({
  open,
  matches,
  truncated = false,
  partial = false,
  onDismiss,
}: DuplicateWorkitemsModalProps) {
  const { t } = useTranslation('workitem');
  const systemLabel = useSystemLabel();
  return (
    <Modal
      open={open}
      title={t('duplicateCheck.title')}
      onCancel={onDismiss}
      destroyOnHidden
      footer={[
        <Button key="dismiss" onClick={onDismiss}>
          {t('duplicateCheck.dismiss')}
        </Button>,
      ]}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Text type="secondary">{t('duplicateCheck.description')}</Text>
        <ul className="aw-duplicate-matches" style={{ margin: 0, paddingLeft: 18 }}>
          {matches.map((match) => {
            const sameIntent = match.matchType === SAME_INTENT_MATCH;
            return (
              <li key={`${match.matchType}-${match.id}`} style={{ marginBottom: 8 }}>
                <Space direction="vertical" size={2} style={{ width: '100%' }}>
                  <Space size={4} wrap>
                    <Text strong>{match.title}</Text>
                    <Tag color={sameIntent ? 'orange' : 'blue'}>
                      {sameIntent
                        ? t('duplicateCheck.matchType.sameIntent')
                        : t('duplicateCheck.matchType.exactTitle')}
                    </Tag>
                  </Space>
                  <Text type="secondary">{t('duplicateCheck.id', { id: match.id })}</Text>
                  {match.statusName ? <Text type="secondary">{systemLabel(match.statusLabelKey, match.statusName)}</Text> : null}
                  {match.url ? (
                    <Link href={match.url} target="_blank" rel="noopener noreferrer">
                      {t('duplicateCheck.open')}
                    </Link>
                  ) : null}
                </Space>
              </li>
            );
          })}
        </ul>
        {truncated ? <Text type="warning">{t('duplicateCheck.truncated')}</Text> : null}
        {partial ? <Text type="warning">{t('duplicateCheck.partial')}</Text> : null}
      </Space>
    </Modal>
  );
}
