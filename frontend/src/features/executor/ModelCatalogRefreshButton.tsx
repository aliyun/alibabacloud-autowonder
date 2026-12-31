import { useEffect, useState } from 'react';
import { Button, Tooltip, message } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { ApiError } from '@/shared/types/common';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { refreshExecutorModelCatalog } from './api';
import type { ExecutorModelCatalog, ExecutorModelCatalogProvider } from './api';
import './ExecutorListPage.css';

const REFRESH_COOLDOWN_SECONDS = 5;
const cooldownUntil = new Map<string, number>();
const cooldownListeners = new Set<() => void>();

function notifyCooldown() {
  cooldownListeners.forEach((listener) => listener());
}

function secondsRemaining(key: string): number {
  const until = cooldownUntil.get(key) ?? 0;
  if (until <= Date.now()) {
    if (until) cooldownUntil.delete(key);
    return 0;
  }
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

function startCooldown(key: string, seconds: number) {
  if (seconds <= 0) return;
  cooldownUntil.set(key, Date.now() + seconds * 1000);
  notifyCooldown();
}

function useCooldownRemaining(key: string): number {
  const [remaining, setRemaining] = useState(() => secondsRemaining(key));
  useEffect(() => {
    const update = () => setRemaining(secondsRemaining(key));
    update();
    cooldownListeners.add(update);
    return () => { cooldownListeners.delete(update); };
  }, [key]);
  const cooling = remaining > 0;
  useEffect(() => {
    if (!cooling) return;
    const timer = window.setInterval(() => setRemaining(secondsRemaining(key)), 250);
    return () => window.clearInterval(timer);
  }, [key, cooling]);
  return remaining;
}

export function ModelCatalogRefreshButton({
  provider,
  onRefreshed,
  className,
  size = 'middle',
}: {
  provider?: ExecutorModelCatalogProvider | null;
  onRefreshed?: (catalog: ExecutorModelCatalog) => void;
  className?: string;
  size?: 'small' | 'middle';
}) {
  const { t } = useTranslation('executor');
  const access = useAccessCommand();
  const queryClient = useQueryClient();
  const workspace = useAuthStore((state) => state.currentWorkspace?.id);
  const key = provider ? `${workspace ?? 'none'}:${provider}` : '';
  const remaining = useCooldownRemaining(key);
  const mutation = useMutation({
    mutationFn: (value: ExecutorModelCatalogProvider) => refreshExecutorModelCatalog(value),
  });
  if (!provider) return null;
  const cooling = remaining > 0;
  const ariaLabel = cooling
    ? t('refreshModelCatalogCooldownAria', { seconds: remaining })
    : t('refreshModelCatalog');
  const tooltip = cooling
    ? t('refreshModelCatalogCooldown', { seconds: remaining })
    : t('refreshModelCatalogHelp');
  const handleRefresh = () => {
    if (cooling || mutation.isPending) return;
    access('READ_WRITE', t('accessRefreshModelCatalog'), () => {
      mutation.mutate(provider, {
        onSuccess: (data) => {
          queryClient.setQueryData(['executor-model-catalog', provider], data);
          void queryClient.invalidateQueries({ queryKey: ['runtime-binding-models'] });
          onRefreshed?.(data);
          startCooldown(key, REFRESH_COOLDOWN_SECONDS);
          message.success(t('refreshModelCatalogSuccess', { total: data.models?.length ?? 0 }));
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === '10429') {
            startCooldown(key, REFRESH_COOLDOWN_SECONDS);
          }
          message.error(error instanceof ApiError && error.message ? error.message : t('refreshModelCatalogFailed'));
        },
      });
    }, 'EXECUTOR');
  };
  return (
    <Tooltip title={tooltip}>
      <span className={`executor-model-refresh-wrap${className ? ` ${className}` : ''}`}>
        <Button
          type="text"
          size={size}
          className="executor-model-refresh"
          aria-label={ariaLabel}
          icon={<AwStrokeIcon name="refresh" />}
          loading={mutation.isPending}
          disabled={cooling}
          onClick={handleRefresh}
        >
          {cooling ? (
            <span className="executor-model-refresh-countdown" aria-hidden="true">
              {t('refreshModelCatalogCooldownShort', { seconds: remaining })}
            </span>
          ) : null}
        </Button>
      </span>
    </Tooltip>
  );
}
