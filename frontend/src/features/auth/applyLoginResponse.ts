import { useAuthStore } from '@/shared/auth/store';
import type { LoginResponse } from '@/shared/types/common';

/**
 * Apply a login/SSO response: when email verification is required, only save the 15-minute restricted credential
 * and return true to tell the caller to navigate to the restricted verification page; otherwise write a normal session.
 */
export function applyLoginResponse(resp: LoginResponse): boolean {
  const store = useAuthStore.getState();
  if (resp.sessionPurpose === 'EMAIL_VERIFICATION') {
    // Discard old session tokens before entering restricted mode, so old access/refresh tokens no longer participate in requests.
    store.clearSession();
    store.setRestrictedToken(resp.restrictedToken ?? null);
    store.setUser(resp.user);
    return true;
  }
  store.setTokens(resp.accessToken, resp.refreshToken);
  store.setUser(resp.user);
  return false;
}
