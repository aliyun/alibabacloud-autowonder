import { Typography } from 'antd';
import type { AdministratorContact } from '@/shared/types/administrator';

const { Text } = Typography;

interface Props {
  contacts: AdministratorContact[];
  title: string;
  emptyText: string;
}

/**
 * Contact list shared by registration-pending review, pending-review sign-in and restricted
 * workspace creation: one item per administrator with nickname and email on the same row;
 * the list scrolls within its area when it exceeds the viewport.
 */
export function AdministratorContactList({ contacts, title, emptyText }: Props) {
  if (contacts.length === 0) {
    return <Text type="secondary">{emptyText}</Text>;
  }
  return (
    <div>
      <Text strong>{title}</Text>
      <ul
        data-testid="administrator-contact-list"
        style={{
          maxHeight: '35vh',
          overflowY: 'auto',
          paddingLeft: 22,
          margin: '8px 0 0',
        }}
      >
        {contacts.map((contact, index) => (
          <li key={`${contact.email ?? contact.nickname ?? 'admin'}-${index}`} style={{ padding: '4px 0' }}>
            <span
              style={{
                display: 'inline-flex',
                maxWidth: '100%',
                gap: '4px 12px',
                flexWrap: 'wrap',
                alignItems: 'baseline',
                overflowWrap: 'anywhere',
              }}
            >
              {contact.nickname ? <strong>{contact.nickname}</strong> : null}
              {contact.email ? <Text type="secondary">{contact.email}</Text> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
