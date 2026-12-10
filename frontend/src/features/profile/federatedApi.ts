import { apiClient } from '@/shared/api/client';

/** External identities bound to the current account; issuer/subject are the binding keys, visible only to the owner. */
export interface FederatedIdentity {
  id: number;
  providerId: number;
  providerName: string;
  protocol: string;
  issuer: string;
  subject: string;
  displayName: string | null;
  email: string | null;
  lastLoginAt: string | null;
  gmtCreate: string | null;
}

export const USER_FEDERATED_IDENTITIES_QUERY_KEY = ['user-federated-identities'] as const;

export async function listMyFederatedIdentities(): Promise<FederatedIdentity[]> {
  const resp = await apiClient.get<FederatedIdentity[]>('/api/users/me/federated-identities');
  return resp.data;
}

/** The logged-in user claims a binding ticket: binds the verified enterprise identity to the current session account. */
export async function claimFederatedIdentity(ticket: string): Promise<FederatedIdentity> {
  const resp = await apiClient.post<FederatedIdentity>('/api/users/me/federated-identities/claim', { ticket });
  return resp.data;
}

/** Protected binding initiation: returns the IdP authorization URL; after a full-page navigation the callback establishes the binding. */
export async function startFederatedBinding(providerId: number): Promise<string> {
  const resp = await apiClient.post<{ authorizeUrl: string }>('/api/users/me/federated-identities/bind-start', { providerId });
  return resp.data.authorizeUrl;
}

export async function unbindFederatedIdentity(identityId: number): Promise<void> {
  await apiClient.delete<void>(`/api/users/me/federated-identities/${identityId}`);
}
