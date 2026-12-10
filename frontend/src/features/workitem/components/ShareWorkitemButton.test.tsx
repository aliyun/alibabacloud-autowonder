import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import {
  BRANDING_QUERY_KEY,
  DEFAULT_BRANDING,
  type PlatformBranding,
} from '@/features/platform/brandingApi';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { SHARE_FEEDBACK_MS, ShareWorkitemButton } from './ShareWorkitemButton';

// Follow the repo's existing pattern (clarification/CopyMessageButton.test.tsx): mock the library function instead of
// stubbing navigator.clipboard — the fallback branch is already covered by shared/lib/clipboard.test.ts.
vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn(),
}));

const copyMock = vi.mocked(copyTextToClipboard);

// AwStrokeIcon does not expose the icon name in the DOM; distinguish the share / check glyphs by stroke-path features.
const shareGlyph = (container: HTMLElement) => container.querySelector('.aw-stroke-icon circle');
const checkGlyph = (container: HTMLElement) => container.querySelector('.aw-stroke-icon path[d^="M20 6"]');

function branding(overrides: Partial<PlatformBranding> = {}): PlatformBranding {
  return { ...DEFAULT_BRANDING, ...overrides };
}

/** Seed branding data straight into the cache: the share text depends on it, and going through the network would race "the click" against "has the data arrived".
 *  staleTime disables the background refetch on mount so the default handler cannot overwrite the seeded data. */
function renderButton(seed: PlatformBranding | null, props: Partial<React.ComponentProps<typeof ShareWorkitemButton>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  if (seed) queryClient.setQueryData(BRANDING_QUERY_KEY, seed);
  return render(
    <QueryClientProvider client={queryClient}>
      <ShareWorkitemButton workitemId={54863} title="Work item title" {...props} />
    </QueryClientProvider>,
  );
}

describe('ShareWorkitemButton', () => {
  afterEach(() => {
    // Restore all spies before switching back to real timers: if an assertion fails mid-test, the setTimeout/clearTimeout
    // spies would remain on globalThis, and useRealTimers tearing down the fake clocks would then hollow out the globals,
    // making later tests throw "setTimeout is not defined" as soon as a component unmounts.
    vi.restoreAllMocks();
    vi.useRealTimers();
    copyMock.mockReset();
  });

  it('renders a light-gray share entry with the share icon', () => {
    const { container } = renderButton(branding({ domain: null }));

    expect(screen.queryAllByRole('img')).toHaveLength(0);
    const button = screen.getByTestId('workitem-share-button');
    expect(button).toHaveTextContent('Share');
    expect(button).toHaveClass('ant-btn-text');
    expect(shareGlyph(container)).not.toBeNull();
    expect(checkGlyph(container)).toBeNull();
  });

  it('copies the deployment url plus the title in book brackets', async () => {
    copyMock.mockResolvedValue(true);
    renderButton(branding({ domain: 'https://wonder.example.com' }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(copyMock).toHaveBeenCalledWith('https://wonder.example.com/workitems/54863 《Work item title》');
  });

  it('uses the per-deployment endpoint instead of the seeded internal domain', async () => {
    // Private deployment: domain is still the seeded intranet address; the link must land on public-base-url
    copyMock.mockResolvedValue(true);
    renderButton(branding({
      domain: DEFAULT_BRANDING.domain,
      mcpBaseUrl: 'https://aw.customer.internal/api/mcp',
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(copyMock).toHaveBeenCalledWith('https://aw.customer.internal/workitems/54863 《Work item title》');
  });

  it('falls back to the current origin when the branding endpoint is unavailable', async () => {
    server.use(http.get('/api/platform/branding/public', () => new HttpResponse(null, { status: 500 })));
    copyMock.mockResolvedValue(true);
    renderButton(null);

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/workitems/54863 《Work item title》`);
  });

  it('switches to a copied state and reverts after 1.5s', async () => {
    vi.useFakeTimers();
    copyMock.mockResolvedValue(true);
    const { container } = renderButton(branding({ domain: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    // findBy* would hang under fake timers; flush the microtask queue once explicitly to settle the clipboard Promise
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(checkGlyph(container)).not.toBeNull();
    expect(shareGlyph(container)).toBeNull();

    // Pin the 1.5s boundary: no revert before it, revert only when it is reached
    act(() => { vi.advanceTimersByTime(SHARE_FEEDBACK_MS - 1); });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(shareGlyph(container)).not.toBeNull();
  });

  it('resets the 1.5s window on re-click instead of letting the first timer cut ✓ short', async () => {
    vi.useFakeTimers();
    copyMock.mockResolvedValue(true);
    renderButton(branding({ domain: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    // 1000ms since the first click; the first timer still has 500ms left
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.click(screen.getByRole('button', { name: 'Copied' }));
    await act(async () => {});
    expect(copyMock).toHaveBeenCalledTimes(2);

    // 2000ms since the first click: if the second click had not cleared the old timer, ✓ would be retracted early and this would fail
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
  });

  it('reports failure and stays in the idle state when the clipboard write fails', async () => {
    copyMock.mockResolvedValue(false);
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => ({}) as never);
    renderButton(branding({ domain: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(errorSpy).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    errorSpy.mockRestore();
  });

  it('still reports success after a StrictMode remount', async () => {
    // The app runs under React.StrictMode (main.tsx); in dev it mounts → unmounts → mounts again.
    // If mountedRef were only cleared and never reset, it would be pinned to false forever and a successful copy would no longer flip to ✓.
    copyMock.mockResolvedValue(true);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData(BRANDING_QUERY_KEY, branding({ domain: 'https://wonder.example.com' }));
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <ShareWorkitemButton workitemId={54863} title="Work item title" />
        </QueryClientProvider>
      </StrictMode>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(copyMock).toHaveBeenCalledWith('https://wonder.example.com/workitems/54863 《Work item title》');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('clears its feedback timer on unmount so it never sets state afterwards', async () => {
    vi.useFakeTimers();
    copyMock.mockResolvedValue(true);
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const view = renderButton(branding({ domain: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});
    // First prove the feedback timer was actually scheduled; otherwise the "cleaned up" assertion below would be vacuous
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    const feedbackTimerIndex = setSpy.mock.calls.findIndex((args) => args[1] === SHARE_FEEDBACK_MS);
    expect(feedbackTimerIndex).toBeGreaterThanOrEqual(0);
    const feedbackTimerId = setSpy.mock.results[feedbackTimerIndex].value;

    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    view.unmount();

    expect(clearSpy).toHaveBeenCalledWith(feedbackTimerId);
    clearSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('schedules no timer at all when unmounted while the clipboard write is still pending', async () => {
    vi.useFakeTimers();
    // The unmount happened during the await: cleanup already ran, so any timer scheduled afterwards can never be cleared
    let settleCopy: (ok: boolean) => void = () => {};
    copyMock.mockReturnValue(new Promise<boolean>((resolve) => { settleCopy = resolve; }));
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const view = renderButton(branding({ domain: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/workitems/54863 《Work item title》`);
    const hasFeedbackTimer = () => setSpy.mock.calls.some((args) => args[1] === SHARE_FEEDBACK_MS);
    expect(hasFeedbackTimer()).toBe(false);

    view.unmount();
    settleCopy(true);
    await act(async () => {});

    expect(hasFeedbackTimer()).toBe(false);
    // Even if one did leak, burn it down here so it cannot pollute later tests
    act(() => { vi.advanceTimersByTime(SHARE_FEEDBACK_MS * 2); });
    setSpy.mockRestore();
  });
});
