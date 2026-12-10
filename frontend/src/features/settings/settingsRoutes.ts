/** Config pages still hosted by the settings center shell; pages like /agents belong to the settings space in navigation (panel items). */
export const SETTINGS_NAV_PREFIXES = [
  '/status-templates',
  '/integrations',
  '/audit-logs',
  '/settings',
] as const;

export function isSettingsRoute(pathname: string) {
  return SETTINGS_NAV_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
