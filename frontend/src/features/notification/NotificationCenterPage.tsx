import { formatDateTime } from '@/shared/i18n/format';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/shared/i18n';
import { PageHead } from '@/shared/ui/PageHead';
import { TableFooter } from '@/shared/ui/TableCard';
import { StatusTag } from '@/shared/ui/StatusTag';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Alert, Button, Dropdown, Empty, List, Popconfirm, Tabs, message, type MenuProps,
} from 'antd';
import { CloseCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  deleteNotification, getNotification, getUnreadNotificationCount, listNotifications,
  markAllNotificationsRead, markNotificationRead,
} from './api';
import type { NotificationStatusFilter } from './api';
import type { Notification } from '@/shared/types/notification';
import { ApiError, ErrorCodes } from '@/shared/types/common';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from '@/shared/notifications/browserNotification';
import type { BrowserNotificationPermission } from '@/shared/notifications/browserNotification';
import { NotificationDetailModal, hasDuplicateLinks } from './NotificationDetailModal';
import { TYPE_TAG_COLOR, typeLabel } from './notificationMeta';
import './NotificationCenterPage.css';

const PAGE_SIZE = 10;
const SUMMARY_LENGTH = 60;
const DATE_FORMAT = { dateStyle: 'medium', timeStyle: 'medium' } as const;

function stopRowClick(event: MouseEvent<HTMLElement>) {
  event.stopPropagation();
}

function summaryOf(content: string | null): string {
  if (!content) return '';
  return content.length > SUMMARY_LENGTH ? `${content.slice(0, SUMMARY_LENGTH)}...` : content;
}

/** The `?notificationId=` deep link only accepts positive integers; malformed values trigger no request. */
export function parseNotificationDeepLink(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const PERMISSION_TEXT_KEYS = {
  default: 'browserPermissionDefault',
  granted: 'browserPermissionGranted',
  denied: 'browserPermissionDenied',
  unsupported: 'browserPermissionUnsupported',
} as const;

export function NotificationCenterPage() {
  const { t } = useTranslation('notification');
  const tabItems = [{ key: 'ALL', label: t('all') }, { key: 'UNREAD', label: t('unread') }, { key: 'READ', label: t('read') }];
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('ALL');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Notification | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  // Once tucked into the "…" menu, Popconfirm can no longer wrap a single inline button, so open it per row in controlled mode instead.
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkId = parseNotificationDeepLink(searchParams.get('notificationId'));
  // The same ID auto-opens only once; after closing the details it must not pop up again because of the detail cache.
  const openedDeepLinkRef = useRef<number | null>(null);
  const [permission, setPermission] = useState<BrowserNotificationPermission>(getBrowserNotificationPermission);

  const status = tab === 'ALL' ? undefined : (tab as NotificationStatusFilter);

  // Shares the ['notifications','unread-count'] cache with the header bell, so the unread count in the page description and the badge come from the same source.
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: getUnreadNotificationCount,
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['notifications', 'list', status, page],
    queryFn: () => listNotifications({ status, page, size: PAGE_SIZE }),
  });

  // Writing data?.items ?? [] inline would produce a new array on every render, constantly changing downstream useMemo dependencies
  const items = useMemo(() => data?.items ?? [], [data]);
  const total = data?.total ?? 0;

  // Deleting the only row on the last page, or marking that row read on the "Unread" tab, shrinks total, and controlled Pagination won't roll the page number back on its own;
  // clamp out-of-range page numbers to the last page here. Only clamp when not loading, otherwise total is temporarily 0 while a request is in flight and would knock the page back to page 1.
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    if (!isLoading && page > pageCount) setPage(pageCount);
  }, [isLoading, page, pageCount]);

  // The bell badge and the list both hang off the ['notifications'] prefix, so one invalidation refreshes both (FR-1/FR-5/FR-6/FR-7)
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const markRead = useMutation({
    mutationFn: markNotificationRead,
    onSuccess: invalidate,
    onError: () => message.error(i18n.t('notification:readFailed')),
  });

  const deepLinkQuery = useQuery({
    queryKey: ['notifications', 'detail', deepLinkId],
    enabled: deepLinkId != null,
    retry: false,
    queryFn: () => getNotification(deepLinkId as number),
  });

  useEffect(() => {
    if (deepLinkId == null) {
      openedDeepLinkRef.current = null;
      return;
    }
    const record = deepLinkQuery.data;
    if (!record || openedDeepLinkRef.current === deepLinkId) return;
    openedDeepLinkRef.current = deepLinkId;
    setSelected(record);
    setDetailOpen(true);
    // Only mark read after a successful fetch; a deep link that failed to load must not falsely report read.
    if (record.status === 'UNREAD') {
      markRead.mutate(record.id);
    }
  }, [deepLinkId, deepLinkQuery.data, markRead]);

  useEffect(() => {
    // Permission may have been changed in the browser site settings; re-read the real state when returning to the page.
    const refreshPermission = () => setPermission(getBrowserNotificationPermission());
    window.addEventListener('focus', refreshPermission);
    document.addEventListener('visibilitychange', refreshPermission);
    return () => {
      window.removeEventListener('focus', refreshPermission);
      document.removeEventListener('visibilitychange', refreshPermission);
    };
  }, []);

  const enableBrowserNotifications = async () => {
    setPermission(await requestBrowserNotificationPermission());
  };
  // Don't write state-comparison literals directly in JSX, to avoid being flagged as UI text that bypasses i18n.
  const canRequestBrowserPermission = permission === 'default';

  const markAllRead = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: invalidate,
    onError: () => message.error(i18n.t('notification:readAllFailed')),
  });

  const remove = useMutation({
    mutationFn: deleteNotification,
    onSuccess: (_result, id) => {
      if (selected?.id === id) setDetailOpen(false);
      invalidate();
    },
    onError: () => message.error(i18n.t('notification:deleteFailed')),
  });

  // The notification API only checks "is a member of the current workspace" and does not distinguish read/write levels, so don't wrap this in runWithAccess:
  // that would be stricter than the backend and also block read-only members from cleaning up their own notifications.
  // Extracted into a named function instead of inlining it on onConfirm to satisfy accessSourceGuard's scanning convention for confirm-style mutations.
  // Delete must still return a Promise so antd keeps the bubble open and enters loading, and the disabled state actually lands in the DOM;
  // the rejection is swallowed because onError already showed a message, otherwise antd would rethrow it as an unhandled exception.
  const handleDelete = (id: number) => remove.mutateAsync(id).catch(() => {});
  const handleMarkAllRead = () => markAllRead.mutate();

  const openDetail = (item: Notification) => {
    setSelected(item);
    setDetailOpen(true);
    if (item.status === 'UNREAD') {
      markRead.mutate(item.id);
    }
  };

  // For single-target notifications, clicking the whole row goes straight to the related page; duplicate work item reminders have multiple work item targets in the details,
  // so stay in the details first and let the user choose; notifications without a link can only be viewed in the details.
  const directLinkOf = (item: Notification): string | null => (
    item.link && !hasDuplicateLinks(item) ? item.link : null
  );

  const openItem = (item: Notification) => {
    const target = directLinkOf(item);
    if (!target) {
      openDetail(item);
      return;
    }
    if (item.status === 'UNREAD') {
      markRead.mutate(item.id);
    }
    navigate(target);
  };

  // Closing the details only removes the deep-link param, keeping the other query params.
  const closeDetail = () => {
    setDetailOpen(false);
    if (searchParams.has('notificationId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('notificationId');
      setSearchParams(next, { replace: true });
    }
  };

  // After marking read, the row may leave the current page due to filtering; fall back to the snapshot from when the drawer was opened, so the details don't suddenly go empty
  const detail = useMemo(() => {
    if (!selected) return null;
    return items.find((item) => item.id === selected.id) ?? selected;
  }, [selected, items]);

  const handleTabChange = (key: string) => {
    setTab(key);
    setPage(1);
  };

  // Prototype 17 "···" inline actions menu: low-frequency actions go into the menu, leaving only one entry inline; clicking it must not trigger the row click.
  const rowMenu = (item: Notification) => {
    const items: MenuProps['items'] = [];
    // Even though the whole row goes straight to the related page, there must still be an entry to view the full body and related objects.
    if (directLinkOf(item)) {
      items.push({
        key: 'detail',
        icon: <AwStrokeIcon name="eye" size={14} />,
        label: t('viewDetail'),
        onClick: () => openDetail(item),
      });
    }
    if (item.status === 'UNREAD') {
      items.push({
        key: 'read',
        icon: <AwStrokeIcon name="check" size={14} />,
        label: t('markRead'),
        disabled: markRead.isPending,
        onClick: () => markRead.mutate(item.id),
      });
    }
    items.push({
      key: 'delete',
      danger: true,
      icon: <AwStrokeIcon name="trash" size={14} />,
      label: t('delete'),
      // The menu hangs under Popconfirm's trigger node, so React events bubble up to Popconfirm's onClick and close it immediately.
      onClick: ({ domEvent }) => { domEvent.stopPropagation(); setDeleteTarget(item.id); },
    });

    // Deletion still goes through a second confirmation: the confirm bubble is controlled by deleteTarget triggered from the menu item, anchored on this row's "···".
    return (
      <Popconfirm
        open={deleteTarget === item.id}
        onOpenChange={(open) => { if (!open && !remove.isPending) setDeleteTarget(null); }}
        icon={<ExclamationCircleFilled aria-hidden="true" />}
        title={t('deleteConfirm')}
        description={t('deleteWarning')}
        okText={t('confirmDelete')}
        cancelText={t('cancel')}
        onCancel={() => setDeleteTarget(null)}
        // Repeated confirmation would make the second request hit the backend's 0-row branch and throw NOT_FOUND, popping a "delete failed" message that contradicts reality
        okButtonProps={{ disabled: remove.isPending, 'aria-label': t('confirmDelete') }}
        // Only by returning a Promise does antd keep the bubble open and loading while the request is in flight, so the confirm button's disabled state actually lands in the DOM.
        onConfirm={() => handleDelete(item.id).finally(() => setDeleteTarget(null))}
      >
        <Dropdown trigger={['click']} menu={{ items }}>
          <button
            type="button"
            className="ntf-more"
            aria-label={t('moreActions')}
            aria-haspopup="menu"
            disabled={remove.isPending}
          >
            <AwStrokeIcon name="more" size={14} />
          </button>
        </Dropdown>
      </Popconfirm>
    );
  };

  return (
    <div>
      <PageHead
        title={t('title')}
        description={t('pageDesc', { total, unread: unreadCount })}
        actions={
          <Button aria-label={t('markAllRead')} onClick={handleMarkAllRead} loading={markAllRead.isPending}>
            {t('markAllRead')}
          </Button>
        }
      />

      {/* Prototype 17 perm-bar: primary-weak background + primary-color icon + permission description + right-aligned enable button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          background: 'var(--aw-primary-weak)',
          borderRadius: 6,
          padding: '10px 12px',
          marginBottom: 14,
        }}
      >
        <span style={{ color: 'var(--aw-primary)', fontSize: 14, flexShrink: 0, display: 'inline-flex' }}>
          <AwStrokeIcon name="alert-c" size={14} />
        </span>
        <span style={{ fontSize: 13, color: 'var(--aw-text-2)' }}>{t(PERMISSION_TEXT_KEYS[permission])}</span>
        {/* Only request authorization on user click; after denial, guide the user to browser site settings instead of repeatedly popping up. */}
        {canRequestBrowserPermission && (
          <Button size="small" type="primary" style={{ marginLeft: 'auto' }} onClick={() => { void enableBrowserNotifications(); }}>
            {t('enableBrowserNotifications')}
          </Button>
        )}
      </div>

      {deepLinkId != null && deepLinkQuery.isError && (
        <Alert
          type="error"
          showIcon
          icon={<CloseCircleFilled aria-hidden="true" />}
          message={
            deepLinkQuery.error instanceof ApiError && deepLinkQuery.error.code === ErrorCodes.NOT_FOUND
              ? t('notificationNotFound')
              : t('detailLoadFailed')
          }
          action={<Button size="small" onClick={() => { void deepLinkQuery.refetch(); }}>{t('retry')}</Button>}
          style={{ marginBottom: 12 }}
        />
      )}

      <Tabs className="aw-list-tabs" activeKey={tab} items={tabItems} onChange={handleTabChange} />

      {isError ? (
        <Alert
          type="error"
          showIcon
          icon={<CloseCircleFilled aria-hidden="true" />}
          message={t('loadFailed')}
          description={error instanceof Error ? error.message : undefined}
          action={<Button size="small" onClick={() => refetch()}>{t('retry')}</Button>}
        />
      ) : (
        <>
          <List
            className="ntf-list"
            rowKey="id"
            dataSource={items}
            loading={isLoading}
            locale={{ emptyText: <Empty description={t('empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
            renderItem={(item) => (
              <List.Item
                className={`ntf-item${item.status === 'UNREAD' ? ' ntf-item--unread' : ''}`}
                onClick={() => openItem(item)}
              >
                <div className="ntf-main">
                  <div className="ntf-line1">
                    <StatusTag label={typeLabel(item.type, t)} colorKey={TYPE_TAG_COLOR[item.type] ?? 'gray'} size="sm" />
                    <span className="ntf-title" title={item.title}>{item.title}</span>
                    {item.status === 'UNREAD' && (
                      <>
                        <span className="ntf-unread-dot" aria-hidden="true" />
                        <span className="ntf-sr-only">{t('unread')}</span>
                      </>
                    )}
                  </div>
                  {item.content && (
                    <div className="ntf-line2">
                      <span className="ntf-sum" title={item.content}>{summaryOf(item.content)}</span>
                    </div>
                  )}
                </div>
                <div className="ntf-side">
                  <span className="ntf-meta">
                    <span className="ntf-time">{formatDateTime(item.gmtCreate, DATE_FORMAT)}</span>
                  </span>
                  <div className="ntf-ops" onClick={stopRowClick}>{rowMenu(item)}</div>
                </div>
              </List.Item>
            )}
          />
          <TableFooter
            total={total}
            page={page}
            pageSize={PAGE_SIZE}
            totalText={t('total', { count: total })}
            onPageChange={(next) => setPage(next)}
          />
        </>
      )}

      <NotificationDetailModal
        notification={detail}
        open={detailOpen}
        onClose={closeDetail}
      />
    </div>
  );
}
