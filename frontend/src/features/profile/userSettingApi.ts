import { apiClient } from '@/shared/api/client';

/**
 * User-level preference settings (backend `user_setting` table).
 *
 * key is an open namespace; every user-level preference reuses this set of APIs instead of adding a dedicated endpoint per preference.
 * Values are always JSON text: scalars are written as `"shift-enter"`, complex structures as objects; the backend only validates parseability and length.
 */
export interface UserSetting {
  key: string;
  valueJson: string | null;
}

export function userSettingQueryKey(key: string): readonly ['user-setting', string] {
  return ['user-setting', key] as const;
}

export const USER_SETTINGS_QUERY_KEY = ['user-settings'] as const;

export async function listMySettings(): Promise<UserSetting[]> {
  const resp = await apiClient.get<UserSetting[]>('/api/users/me/settings');
  return resp.data;
}

/** When never set, the backend returns `{ key, valueJson: null }` rather than 404, so callers need no missing-value branch. */
export async function getMySetting(key: string): Promise<UserSetting> {
  const resp = await apiClient.get<UserSetting>(
    `/api/users/me/settings/${encodeURIComponent(key)}`,
  );
  return resp.data;
}

export async function putMySetting(key: string, valueJson: string | null): Promise<UserSetting> {
  const resp = await apiClient.put<UserSetting>(
    `/api/users/me/settings/${encodeURIComponent(key)}`,
    { valueJson },
  );
  return resp.data;
}

export async function deleteMySetting(key: string): Promise<void> {
  await apiClient.delete<void>(`/api/users/me/settings/${encodeURIComponent(key)}`);
}
