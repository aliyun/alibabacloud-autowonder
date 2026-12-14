import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectStartupOs } from './startupOs';

// detectStartupOs only decides the command output format (posix / windows); launch values always come from the server-side database config.
// Verify the output-format decision per platform here, including that it never throws when navigator is entirely unavailable.
function stubNavigator(navigator: unknown): void {
  vi.stubGlobal('navigator', navigator);
}

describe('detectStartupOs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports windows for a Windows browser platform', () => {
    stubNavigator({ platform: 'Win32', userAgent: 'Mozilla/5.0' });
    expect(detectStartupOs()).toBe('windows');
  });

  it('falls back to the user agent when the platform is blank', () => {
    stubNavigator({ platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
    expect(detectStartupOs()).toBe('windows');
  });

  // jsdom's platform is an empty string and its UA contains "darwin"; matching the 'win' substring would misclassify mac as windows
  it('keeps posix for a darwin user agent when the platform is blank', () => {
    stubNavigator({
      platform: '',
      userAgent: 'Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/22.1.0',
    });
    expect(detectStartupOs()).toBe('posix');
  });

  it.each([
    ['MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'],
    ['Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)'],
  ])('reports posix for the non-Windows platform %s', (platform, userAgent) => {
    stubNavigator({ platform, userAgent });
    expect(detectStartupOs()).toBe('posix');
  });

  it('reports posix when the platform and user agent are both unavailable', () => {
    stubNavigator({});
    expect(detectStartupOs()).toBe('posix');
  });

  it('reports posix instead of throwing when navigator is missing', () => {
    stubNavigator(undefined);
    expect(detectStartupOs()).toBe('posix');
  });
});
