import { DEFAULT_BRANDING, type PlatformBranding } from './brandingApi';

const MCP_PATH_SUFFIX = '/api/mcp';

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

/**
 * The address users access the platform at. Private deployments have no unified domain, so any link
 * meant for others must be computed on the fly: first the admin-entered "deployment domain", then the
 * deployment-level `autowonder.public-base-url` (the backend delivers it as
 * `mcpBaseUrl = public-base-url + /api/mcp`), and only then fall back to the current origin.
 * The priority matches the backend PlatformBrandingService.effectivePublicBaseUrl — the seeded
 * DEFAULT_DOMAIN is an intranet address, unreachable in private deployments and equivalent to unconfigured.
 */
export function resolvePlatformBaseUrl(branding?: PlatformBranding | null): string {
  const domain = branding?.domain?.trim();
  if (domain && domain !== DEFAULT_BRANDING.domain) {
    return stripTrailingSlashes(domain);
  }
  const mcpBaseUrl = branding?.mcpBaseUrl?.trim();
  if (mcpBaseUrl?.endsWith(MCP_PATH_SUFFIX)) {
    const base = stripTrailingSlashes(mcpBaseUrl.slice(0, -MCP_PATH_SUFFIX.length));
    if (base) return base;
  }
  return stripTrailingSlashes(window.location.origin);
}
