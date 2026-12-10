import { Form, Select } from 'antd';
import type { FormInstance } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getSquadMembers, listSquads } from '@/features/squad/api';
import type { SquadMember } from '@/features/squad/api';
import './createFields.css';

interface DeliveryTargetFieldsProps {
  form: FormInstance;
  /** The delivery modal must select a squad and an agent; workbench default creation allows leaving them blank to mean not assigning yet. */
  required: boolean;
}

/** Squad/agent selection linkage; the delivery modal and the workbench create form share the same query and validation source. */
export function DeliveryTargetFields({ form, required }: DeliveryTargetFieldsProps) {
  const { t } = useTranslation('workitem');
  const squadId = Form.useWatch('squadId', form);
  const { data: squads } = useQuery({
    queryKey: ['squads', 'delivery-start'],
    queryFn: () => listSquads({ pageNum: 1, pageSize: 100 }),
  });
  const { data: members = [], isFetching: membersLoading } = useQuery({
    queryKey: ['squad-members', squadId],
    queryFn: () => getSquadMembers(squadId),
    enabled: !!squadId,
  });

  return (
    <>
      <div className={required ? undefined : 'aw-delivery-row'}>
        <Form.Item
          name="squadId"
          label={required ? t('start.squad') : (
            <>{t('create.deliverySquad')}<span className="aw-optional-tag">{t('create.optional')}</span></>
          )}
          rules={required ? [{ required: true, message: t('start.squadRequired') }] : undefined}
        >
          <Select
            placeholder={t('start.squadPlaceholder')}
            allowClear={!required}
            options={(squads?.list || []).map((s) => ({ value: s.id, label: s.name }))}
            onChange={() => form.setFieldValue('agentId', undefined)}
          />
        </Form.Item>
        <Form.Item
          name="agentId"
          label={required ? t('start.agent') : (
            <>{t('create.deliveryAgent')}<span className="aw-optional-tag">{t('create.optional')}</span></>
          )}
          rules={required ? [{ required: true, message: t('start.agentRequired') }] : undefined}
        >
          <Select
            placeholder={squadId ? t('start.memberPlaceholder') : t('start.chooseSquadFirst')}
            disabled={!squadId}
            allowClear={!required}
            loading={membersLoading}
            options={members
              .filter((member: SquadMember) => member.agentKind !== 'PLATFORM')
              .map((member: SquadMember) => ({
                value: member.agentId,
                label: member.roleCode
                  ? t('start.memberLabel', { name: member.agentName, role: member.roleCode })
                  : member.agentName,
              }))}
          />
        </Form.Item>
      </div>
      {!required && <div className="aw-delivery-hint">{t('create.deliveryOptionalHint')}</div>}
    </>
  );
}
