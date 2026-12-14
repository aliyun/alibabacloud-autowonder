import { apiClient } from '@/shared/api/client';

export type FederationProtocol = 'SAML2' | 'OIDC';

/** IdP instance from the platform administrator's view; enabled is 1/0, matching the backend field. */
export interface FederationIdp {
  id: number;
  name: string;
  description: string | null;
  enabled: number;
}

/** Protocol connection from the platform administrator's view; secrets appear only as a mask and a configured flag. */
export interface FederationConnection {
  id: number;
  idpId: number;
  idpName: string | null;
  name: string;
  protocol: FederationProtocol | string;
  enabled: number;
  issuer: string | null;
  samlSsoUrl: string | null;
  samlCert: string | null;
  oidcAuthorizeUrl: string | null;
  oidcTokenUrl: string | null;
  oidcJwksUrl: string | null;
  clientId: string | null;
  clientSecretMasked: string | null;
  clientSecretConfigured: boolean;
  scopes: string | null;
  subjectClaim: string | null;
  nameClaim: string | null;
  emailClaim: string | null;
  /** Claim name for the AutoWonder username in the authentication result; empty keeps the random username. */
  usernameClaim: string | null;
  /** Attribute name for the Feishu user_id in the authentication result; empty means no sync. */
  feishuUserIdClaim: string | null;
  /** Automatically create an internal regular account on first login when unbound. */
  autoProvision: boolean;
  /** Bind an existing local account by the mapped username; requires the username claim to be configured as well. */
  bindExistingByUsername: boolean;
  /** The single default login entry derived from the platform's single-row configuration. */
  defaultLogin: boolean;
  allowedTenants: string | null;
  sortOrder: number | null;
}

/** Platform authentication configuration: the registration switch and the platform-wide single default connection. */
export interface PlatformAuthConfig {
  registrationEnabled: boolean;
  defaultProviderId: number | null;
}

export interface UpdatePlatformAuthConfigParams {
  registrationEnabled?: boolean;
  defaultProviderId?: number;
  clearDefaultProvider?: boolean;
}

/** Read-only overview visible to regular users: fields are projected by a backend whitelist, excluding endpoints, certificates, client IDs and secrets. */
export interface FederationOverviewIdp {
  id: number;
  name: string;
  enabled: number;
}

export interface FederationOverviewConnection {
  id: number;
  idpId: number;
  idpName: string | null;
  name: string;
  protocol: FederationProtocol | string;
  enabled: number;
  clientSecretConfigured: boolean;
}

export interface FederationOverview {
  idps: FederationOverviewIdp[];
  connections: FederationOverviewConnection[];
}

export interface CreateIdpParams {
  name: string;
  description?: string | null;
}

export interface UpdateIdpParams {
  name?: string;
  description?: string | null;
  enabled?: number;
}

export interface CreateConnectionParams {
  idpId: number;
  protocol: FederationProtocol;
  name: string;
  enabled?: number;
  issuer: string;
  samlSsoUrl?: string | null;
  samlCert?: string | null;
  oidcAuthorizeUrl?: string | null;
  oidcTokenUrl?: string | null;
  oidcJwksUrl?: string | null;
  clientId?: string | null;
  clientSecret?: string | null;
  scopes?: string | null;
  subjectClaim?: string | null;
  nameClaim?: string | null;
  emailClaim?: string | null;
  usernameClaim?: string | null;
  feishuUserIdClaim?: string | null;
  autoProvision?: number;
  bindExistingByUsername?: number;
  defaultLogin?: boolean;
  allowedTenants?: string | null;
}

/** idpId and protocol cannot be changed once created; update requests carry only the remaining fields. */
export interface UpdateConnectionParams {
  name?: string;
  enabled?: number;
  issuer?: string;
  samlSsoUrl?: string | null;
  samlCert?: string | null;
  oidcAuthorizeUrl?: string | null;
  oidcTokenUrl?: string | null;
  oidcJwksUrl?: string | null;
  clientId?: string | null;
  clientSecret?: string | null;
  scopes?: string | null;
  subjectClaim?: string | null;
  nameClaim?: string | null;
  emailClaim?: string | null;
  usernameClaim?: string | null;
  feishuUserIdClaim?: string | null;
  autoProvision?: number;
  bindExistingByUsername?: number;
  defaultLogin?: boolean;
  allowedTenants?: string | null;
}

export const FEDERATION_IDPS_QUERY_KEY = ['platform', 'federation', 'idps'] as const;
export const FEDERATION_CONNECTIONS_QUERY_KEY = ['platform', 'federation', 'connections'] as const;
export const FEDERATION_OVERVIEW_QUERY_KEY = ['platform', 'federation', 'overview'] as const;
export const FEDERATION_AUTH_CONFIG_QUERY_KEY = ['platform', 'federation', 'auth-config'] as const;
export const PLATFORM_IM_SELECTION_QUERY_KEY = ['platform', 'im-channels', 'selection'] as const;

export interface PlatformImSelection {
  provider: string;
}

/** Current platform message channel: the Feishu mapping only takes effect when it is FEISHU. */
export async function fetchPlatformImSelection(): Promise<PlatformImSelection> {
  const resp = await apiClient.get<PlatformImSelection>('/api/platform/im-channels/selection');
  return resp.data;
}

const IDPS_PATH = '/api/platform/federation/idps';
const CONNECTIONS_PATH = '/api/platform/federation/connections';
const OVERVIEW_PATH = '/api/platform/federation/overview';
const AUTH_CONFIG_PATH = '/api/platform/federation/auth-config';

export async function fetchPlatformAuthConfig(): Promise<PlatformAuthConfig> {
  const resp = await apiClient.get<PlatformAuthConfig>(AUTH_CONFIG_PATH);
  return resp.data;
}

export async function updatePlatformAuthConfig(
  params: UpdatePlatformAuthConfigParams,
): Promise<PlatformAuthConfig> {
  const resp = await apiClient.put<PlatformAuthConfig>(AUTH_CONFIG_PATH, params);
  return resp.data;
}

/** Readable by any signed-in user; returns only the whitelisted overview — admin-side CRUD still goes through the administrator endpoints. */
export async function fetchFederationOverview(): Promise<FederationOverview> {
  const resp = await apiClient.get<FederationOverview>(OVERVIEW_PATH);
  return resp.data;
}

export async function fetchFederationIdps(): Promise<FederationIdp[]> {
  const resp = await apiClient.get<FederationIdp[]>(IDPS_PATH);
  return resp.data;
}

export async function createFederationIdp(params: CreateIdpParams): Promise<FederationIdp> {
  const resp = await apiClient.post<FederationIdp>(IDPS_PATH, params);
  return resp.data;
}

export async function updateFederationIdp(id: number, params: UpdateIdpParams): Promise<FederationIdp> {
  const resp = await apiClient.put<FederationIdp>(`${IDPS_PATH}/${id}`, params);
  return resp.data;
}

export async function fetchFederationConnections(): Promise<FederationConnection[]> {
  const resp = await apiClient.get<FederationConnection[]>(CONNECTIONS_PATH);
  return resp.data;
}

export async function createFederationConnection(params: CreateConnectionParams): Promise<FederationConnection> {
  const resp = await apiClient.post<FederationConnection>(CONNECTIONS_PATH, params);
  return resp.data;
}

export async function updateFederationConnection(
  id: number,
  params: UpdateConnectionParams,
): Promise<FederationConnection> {
  const resp = await apiClient.put<FederationConnection>(`${CONNECTIONS_PATH}/${id}`, params);
  return resp.data;
}

/** The callback URL matches the backend: based on the deployment's public address, not the current access origin. */
export function federationCallbackUrl(connectionId: number, protocol: string, baseUrl: string): string {
  const suffix = protocol === 'SAML2' ? '/acs' : '/callback';
  return `${baseUrl}/api/auth/sso/${connectionId}${suffix}`;
}
