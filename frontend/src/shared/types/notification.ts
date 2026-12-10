export interface NotificationLink {
  kind: 'SUBMITTED' | 'DUPLICATE';
  title: string;
  url: string;
}

export interface Notification {
  id: number;
  type: string;
  title: string;
  content: string | null;
  link: string | null;
  refType: string | null;
  refId: number | null;
  status: 'UNREAD' | 'READ';
  gmtCreate: string;
  relatedLinks: NotificationLink[] | null;
}

export interface NotificationPage {
  items: Notification[];
  total: number;
}

/** Realtime events carry only locator information; the body is filled in by the authenticated detail endpoint. */
export interface NotificationCreatedPayload {
  workspaceId: number;
  recipientId: number;
  notificationId: number;
}

export interface NotificationPref {
  type: string;
  inApp: boolean;
  dingtalk: boolean;
}
