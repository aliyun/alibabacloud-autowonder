import { apiClient } from '@/shared/api/client';
import type { Notification, NotificationPage } from '@/shared/types/notification';

export type NotificationStatusFilter = 'UNREAD' | 'READ';

export interface NotificationListParams {
  status?: NotificationStatusFilter;
  page: number;
  size: number;
}

export async function listNotifications(params: NotificationListParams): Promise<NotificationPage> {
  const resp = await apiClient.get<NotificationPage>('/api/notifications', { params });
  return resp.data;
}

/** Unread count; shares the ['notifications','unread-count'] query cache with the header bell. */
export async function getUnreadNotificationCount(): Promise<number> {
  const resp = await apiClient.get<number>('/api/notifications/unread-count');
  return resp.data;
}

/** Reads the current user's notification by ID; notifications outside the current page can also open details, with ownership enforced server-side. */
export async function getNotification(id: number): Promise<Notification> {
  const resp = await apiClient.get<Notification>(`/api/notifications/${id}`);
  return resp.data;
}

export function markNotificationRead(id: number) {
  return apiClient.post(`/api/notifications/${id}/read`);
}

export function markAllNotificationsRead() {
  return apiClient.post('/api/notifications/read-all');
}

export function deleteNotification(id: number) {
  return apiClient.delete(`/api/notifications/${id}`);
}
