import { useTranslation } from 'react-i18next';
import { Button, Card, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import { Table } from '@/shared/theme/ThemedTable';
import { NoticeTip } from '@/shared/ui/NoticeTip';
import {
  FEDERATION_OVERVIEW_QUERY_KEY,
  fetchFederationOverview,
  type FederationOverviewConnection,
  type FederationOverviewIdp,
} from './ssoApi';

const { Text } = Typography;

/**
 * Read-only SSO overview for non-platform-administrators. Data comes from a separate whitelisted endpoint;
 * no create, edit or enable/disable entry is offered here, and admin-side fields are not rendered.
 */
export function SsoOverviewPanel() {
  const { t } = useTranslation('platform');
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: FEDERATION_OVERVIEW_QUERY_KEY,
    queryFn: fetchFederationOverview,
    retry: false,
  });

  if (error) {
    return (
      <Card styles={{ body: { padding: 18 } }}>
        <NoticeTip
          kind="error"
          title={t('ssoLoadFailed')}
          detail={error instanceof Error ? error.message : t('retryLater')}
          action={
            <Button size="small" onClick={() => { void refetch(); }}>
              {t('ssoRetry')}
            </Button>
          }
        />
      </Card>
    );
  }

  const idps = data?.idps ?? [];
  const connections = data?.connections ?? [];

  const idpColumns: ColumnsType<FederationOverviewIdp> = [
    {
      title: t('ssoIdpName'),
      dataIndex: 'name',
      align: 'left',
      render: (name: string) => <Text strong>{name}</Text>,
    },
    {
      title: t('ssoIdpStatus'),
      key: 'status',
      width: 180,
      render: (_, idp) => (
        <Tag color={idp.enabled === 1 ? 'green' : 'default'}>
          {idp.enabled === 1 ? t('enabled') : t('disabled')}
        </Tag>
      ),
    },
  ];

  const connectionColumns: ColumnsType<FederationOverviewConnection> = [
    {
      title: t('ssoConnectionName'),
      dataIndex: 'name',
      align: 'left',
      render: (name: string) => <Text strong>{name}</Text>,
    },
    {
      title: t('ssoIdp'),
      dataIndex: 'idpName',
      align: 'left',
      render: (idpName: string | null) => idpName || t('ssoValueMissing'),
    },
    {
      title: t('ssoProtocol'),
      dataIndex: 'protocol',
      width: 120,
      render: (protocol: string) => {
        const label = protocol === 'SAML2' ? t('ssoProtocolSaml') : t('ssoProtocolOidc');
        return <Tag>{label}</Tag>;
      },
    },
    {
      title: t('ssoConnectionStatus'),
      key: 'status',
      width: 160,
      render: (_, connection) => (
        <Tag color={connection.enabled === 1 ? 'green' : 'default'}>
          {connection.enabled === 1 ? t('enabled') : t('disabled')}
        </Tag>
      ),
    },
    {
      title: t('ssoSecretStatus'),
      key: 'clientSecret',
      width: 180,
      // SAML connections do not use a client secret; show a placeholder instead of a misleading "not configured".
      render: (_, connection) => connection.protocol !== 'OIDC'
        ? t('ssoValueMissing')
        : (
          <Tag color={connection.clientSecretConfigured ? 'green' : 'default'}>
            {connection.clientSecretConfigured ? t('ssoSecretConfigured') : t('ssoSecretMissing')}
          </Tag>
        ),
    },
  ];

  return (
    <>
      <NoticeTip kind="info" title={t('ssoOverviewHint')} style={{ marginBottom: 16 }} />

      <Card title={t('ssoIdpSection')} style={{ marginBottom: 16 }} styles={{ body: { padding: 18 } }}>
        <Table<FederationOverviewIdp>
          rowKey="id"
          size="small"
          columns={idpColumns}
          dataSource={idps}
          loading={isLoading}
          pagination={false}
          locale={{ emptyText: t('ssoEmptyIdps') }}
        />
      </Card>

      <Card title={t('ssoConnectionsSection')} styles={{ body: { padding: 18 } }}>
        <Table<FederationOverviewConnection>
          rowKey="id"
          size="small"
          columns={connectionColumns}
          dataSource={connections}
          loading={isLoading}
          pagination={false}
          locale={{ emptyText: t('ssoEmptyConnections') }}
        />
      </Card>
    </>
  );
}
