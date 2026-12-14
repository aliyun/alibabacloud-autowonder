import { apiClient } from '@/shared/api/client';
import type { LoginResponse } from '@/shared/types/common';
import { isAuthEntryPath, sanitizeReturnPath } from '@/shared/auth/returnPath';

/** One enabled connection visible on the sign-in page; the page renders entries only from this list and does not recognize specific vendors. */
export interface SsoProvider {
  providerId: number;
  name: string;
  protocol: string;
  idpName: string;
}

/** Public sign-in page config: the registration switch and the platform's single default connection; excludes management-plane info such as endpoints and certificates. */
export interface SsoLoginConfig {
  registrationEnabled: boolean;
  defaultProviderId: number | null;
}

export interface SsoBindParams {
  ticket: string;
  username: string;
  password: string;
}

export const SSO_PROVIDERS_QUERY_KEY = ['auth', 'sso', 'providers'] as const;
export const SSO_LOGIN_CONFIG_QUERY_KEY = ['auth', 'sso', 'config'] as const;

export async function fetchSsoProviders(): Promise<SsoProvider[]> {
  const resp = await apiClient.get<SsoProvider[]>('/api/auth/sso/providers');
  return resp.data;
}

export async function fetchSsoLoginConfig(): Promise<SsoLoginConfig> {
  const resp = await apiClient.get<SsoLoginConfig>('/api/auth/sso/config');
  return resp.data;
}

/** In-app address that starts sign-in; the redirect target is only included after passing in-app path validation. */
export function ssoStartUrl(providerId: number, next?: string | null): string {
  const base = `/api/auth/sso/${providerId}/start`;
  const safe = sanitizeReturnPath(next);
  // The sign-in, sign-up, and SSO completion pages are not valid redirect targets, consistent with server-side validation.
  return safe && !isAuthEntryPath(safe) ? `${base}?next=${encodeURIComponent(safe)}` : base;
}

/** Full-page browser redirect to the IdP; kept as a separate function for easy test replacement, without changing any auth semantics. */
export function beginSsoLogin(url: string): void {
  window.location.assign(url);
}

/** Exchange a one-time ticket for an AW session; the ticket is short-lived and can only be consumed once. */
export async function exchangeSsoTicket(ticket: string): Promise<LoginResponse> {
  const resp = await apiClient.post<LoginResponse>('/api/auth/sso/session', { ticket });
  return resp.data;
}

/** First-login binding: claim a verified enterprise identity with the username and password of an existing AW account; a session is established directly on success. */
export async function bindSsoIdentity(params: SsoBindParams): Promise<LoginResponse> {
  const resp = await apiClient.post<LoginResponse>('/api/auth/sso/bind', params);
  return resp.data;
}
