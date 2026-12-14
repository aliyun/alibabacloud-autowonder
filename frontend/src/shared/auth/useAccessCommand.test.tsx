import { act, renderHook } from '@testing-library/react';
import { message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccessCommand } from './useAccessCommand';
import { useAuthStore } from './store';

describe('useAccessCommand', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    vi.restoreAllMocks();
  });

  it('reports a clear error and does not invoke a denied command', () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    const command = vi.fn();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    const { result } = renderHook(() => useAccessCommand());

    act(() => result.current('READ_WRITE', 'Edit work item', command));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Edit work item requires Read and write access.');
    expect(command).not.toHaveBeenCalled();
  });

  it('reports both the current level and required admin level', () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    const command = vi.fn();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    const { result } = renderHook(() => useAccessCommand());

    act(() => result.current('ADMIN', 'Delete Executor', command));

    expect(error).toHaveBeenCalledWith('Current access: Read and write access. Delete Executor requires Administrator access.');
    expect(command).not.toHaveBeenCalled();
  });

  it('invokes an allowed command exactly once and returns its result', () => {
    const command = vi.fn(() => 'done');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    const { result } = renderHook(() => useAccessCommand());
    let commandResult: string | undefined;

    act(() => {
      commandResult = result.current('READ_WRITE', 'Edit work item', command);
    });

    expect(command).toHaveBeenCalledTimes(1);
    expect(commandResult).toBe('done');
  });

  it('blocks writes to a read-only domain', () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    const command = vi.fn();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    useAuthStore.getState().setReadOnlyDomains(['SDLC']);
    const { result } = renderHook(() => useAccessCommand());

    act(() => result.current('READ_WRITE', 'update an SDLC workflow', command, 'SDLC'));

    expect(error).toHaveBeenCalledWith('“SDLC workflows” is read-only for your role; cannot update an SDLC workflow.');
    expect(command).not.toHaveBeenCalled();
  });

  it('allows writes to other domains', () => {
    const command = vi.fn(() => 'done');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    useAuthStore.getState().setReadOnlyDomains(['SDLC']);
    const { result } = renderHook(() => useAccessCommand());
    let commandResult: string | undefined;

    act(() => {
      commandResult = result.current('READ_WRITE', 'Edit work item', command, 'WORKITEM');
    });

    expect(command).toHaveBeenCalledTimes(1);
    expect(commandResult).toBe('done');
  });

  it('rechecks the latest store level when an existing callback is invoked', () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    const command = vi.fn();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    const { result } = renderHook(() => useAccessCommand());
    const existingCallback = result.current;

    act(() => {
      useAuthStore.getState().setCurrentWorkspace(
        { id: 1, name: 'O', description: '' },
        'READ_ONLY',
      );
      existingCallback('ADMIN', 'Edit member', command);
    });

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Edit member requires Administrator access.');
    expect(command).not.toHaveBeenCalled();
  });
  it.each(['READ_ONLY', 'READ_WRITE', 'ADMIN'] as const)('allows domain reads for %s', (level) => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, level);
    useAuthStore.getState().setReadOnlyDomains(['SDLC']);
    const command = vi.fn();
    const { result } = renderHook(() => useAccessCommand());
    act(() => result.current('READ_ONLY', 'View workflow', command, 'SDLC'));
    expect(command).toHaveBeenCalledOnce();
  });

  it('grants administrators all domain writes even with a stale snapshot', () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    useAuthStore.getState().setReadOnlyDomains(['SDLC']);
    const command = vi.fn();
    const { result } = renderHook(() => useAccessCommand());
    act(() => result.current('ADMIN', 'Delete workflow', command, 'SDLC'));
    expect(command).toHaveBeenCalledOnce();
  });

});
