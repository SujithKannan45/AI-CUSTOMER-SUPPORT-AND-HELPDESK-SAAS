import { useCallback, useEffect, useId, useRef, useState, type JSX } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { ROUTES, ticketPath } from '@/app/routes/route-paths';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { notificationService } from '@/features/notifications/notification.service';
import {
  NOTIFICATION_PAGE_SIZE,
  type StaffNotification,
} from '@/features/notifications/types';
import { useActiveWorkspace } from '@/features/workspace/use-workspace';
import { cn } from '@/utils/cn.util';
import { formatDateTime } from '@/utils/format-date.util';

type PanelStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Staff notification centre (Prompt 28).
 *
 * Replaces the Prompt 19 status-only bell: the same real `unread-count`
 * endpoint drives the badge, and opening the panel loads the caller's actual
 * inbox (newest first) with mark-as-read, mark-all-read and ticket navigation.
 *
 * Honesty & accessibility:
 * - nothing is invented: no placeholder rows, no optimistic count that the
 *   server did not return, and a failed load shows an error with retry;
 * - the trigger is a disclosure button (`aria-expanded`/`aria-controls`), the
 *   panel is a labelled dialog, Escape closes it and restores focus;
 * - rows are real buttons, so keyboard and screen-reader users get the same
 *   interactions (open + explicit mark-as-read).
 *
 * Notifications that point at an escalation have no staff detail route in this
 * build, so activating them only marks them read — no dead links are created.
 */
export function NotificationButton(): JSX.Element {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const baseId = useId();
  const panelId = `${baseId}-notifications-panel`;

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PanelStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<readonly StaffNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [pendingIds, setPendingIds] = useState<readonly string[]>([]);
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const requestRef = useRef<AbortController | null>(null);

  // Badge: fetched on mount and whenever the active workspace changes.
  useEffect(() => {
    if (workspace === null) {
      setUnreadCount(null);
      return;
    }

    const controller = new AbortController();
    setUnreadCount(null);

    notificationService
      .getUnreadCount(workspace.id, { signal: controller.signal })
      .then((payload) => setUnreadCount(payload.unreadCount))
      .catch(() => {
        // A badge is decorative: failures stay silent and omit the count.
        setUnreadCount(null);
      });

    return () => controller.abort();
  }, [workspace]);

  const load = useCallback(async (): Promise<void> => {
    if (workspace === null) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    setStatus('loading');
    setError(null);

    try {
      const [list, count] = await Promise.all([
        notificationService.list(
          workspace.id,
          { limit: NOTIFICATION_PAGE_SIZE },
          { signal: controller.signal },
        ),
        notificationService.getUnreadCount(workspace.id, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      setItems(list.items);
      setUnreadCount(count.unreadCount);
      setStatus('ready');
    } catch (cause) {
      if (controller.signal.aborted) return;
      setStatus('error');
      setError(
        cause instanceof Error && cause.message.length > 0
          ? cause.message
          : 'Notifications could not be loaded.',
      );
    }
  }, [workspace]);

  // Load when the panel opens; abort any in-flight request when it closes.
  useEffect(() => {
    if (!open) {
      requestRef.current?.abort();
      return;
    }
    void load();
    return () => requestRef.current?.abort();
  }, [open, load]);

  // Escape closes and restores focus; outside clicks dismiss.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent): void => {
      if (containerRef.current !== null && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  async function markRead(notification: StaffNotification): Promise<void> {
    if (workspace === null || notification.readAt !== null) return;
    setPendingIds((current) => [...current, notification.id]);
    try {
      const payload = await notificationService.markRead(workspace.id, notification.id);
      setItems((current) =>
        current.map((item) => (item.id === notification.id ? payload.notification : item)),
      );
      setUnreadCount((current) => (current === null ? current : Math.max(0, current - 1)));
    } catch {
      setError('That notification could not be marked as read.');
    } finally {
      setPendingIds((current) => current.filter((id) => id !== notification.id));
    }
  }

  async function markAllRead(): Promise<void> {
    if (workspace === null || isMarkingAll) return;
    setIsMarkingAll(true);
    setError(null);
    try {
      await notificationService.markAllRead(workspace.id);
      const readAt = new Date().toISOString();
      setItems((current) =>
        current.map((item) => (item.readAt === null ? { ...item, readAt } : item)),
      );
      setUnreadCount(0);
    } catch {
      setError('Notifications could not be marked as read.');
    } finally {
      setIsMarkingAll(false);
    }
  }

  function openNotification(notification: StaffNotification): void {
    void markRead(notification);
    setOpen(false);

    if (notification.entityType === 'ticket') {
      void navigate(ticketPath(notification.entityId));
      return;
    }
    // Conversations open in the inbox; escalations have no detail route yet.
    if (notification.entityType === 'conversation') {
      void navigate(ROUTES.inbox);
    }
  }

  const count = unreadCount ?? 0;
  const triggerLabel =
    unreadCount === null
      ? 'Notifications'
      : count > 0
        ? `Notifications: ${String(count)} unread`
        : 'Notifications: none unread';

  return (
    <div ref={containerRef} className="relative">
      <Tooltip
        content={count > 0 ? `${String(count)} unread notification${count === 1 ? '' : 's'}` : 'Notifications'}
        side="bottom"
      >
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={triggerLabel}
          onClick={() => {
            setOpen((value) => !value);
          }}
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <Bell aria-hidden className="h-4 w-4" />
          {count > 0 ? (
            <span
              aria-hidden
              className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-danger-foreground"
            >
              {count > 99 ? '99+' : count}
            </span>
          ) : null}
        </button>
      </Tooltip>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 z-tooltip mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-surface shadow-popover"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Notifications</p>
              <p className="text-xs text-muted" aria-live="polite">
                {unreadCount === null
                  ? 'Unread count unavailable'
                  : count === 0
                    ? 'You are all caught up'
                    : `${String(count)} unread`}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void markAllRead();
              }}
              isLoading={isMarkingAll}
              disabled={isMarkingAll || count === 0}
              leftIcon={<CheckCheck aria-hidden className="h-3.5 w-3.5" />}
            >
              Mark all read
            </Button>
          </div>

          {error !== null && status === 'ready' ? (
            <p role="status" className="border-b border-border bg-danger-soft px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}

          <div className="max-h-80 overflow-y-auto">
            {status === 'loading' || status === 'idle' ? (
              <div role="status" aria-live="polite" className="space-y-2 p-3">
                <span className="sr-only">Loading notifications…</span>
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : status === 'error' ? (
              <ErrorState
                title="Notifications unavailable"
                message={error ?? undefined}
                onRetry={() => {
                  void load();
                }}
              />
            ) : items.length === 0 ? (
              <EmptyState
                title="No notifications yet"
                message="Assignments, replies and escalations will appear here."
              />
            ) : (
              <ul className="divide-y divide-border">
                {items.map((notification) => {
                  const unread = notification.readAt === null;
                  return (
                    <li key={notification.id} className="flex items-start gap-1 pr-2">
                      <button
                        type="button"
                        onClick={() => {
                          openNotification(notification);
                        }}
                        className={cn(
                          'flex min-w-0 flex-1 items-start gap-2 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                          unread && 'bg-primary/5',
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                            unread ? 'bg-primary' : 'border border-border-strong',
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              'block text-sm leading-5 text-foreground',
                              unread ? 'font-semibold' : 'font-medium',
                            )}
                          >
                            {notification.title}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-muted">
                            {notification.body}
                          </span>
                          <span className="mt-1 block text-[11px] text-muted">
                            <time dateTime={notification.createdAt}>
                              {formatDateTime(notification.createdAt)}
                            </time>{' '}
                            UTC · {unread ? 'Unread' : 'Read'}
                          </span>
                        </span>
                      </button>
                      {unread ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="mt-1"
                          aria-label={`Mark ${notification.title} as read`}
                          isLoading={pendingIds.includes(notification.id)}
                          onClick={() => {
                            void markRead(notification);
                          }}
                        >
                          <Check aria-hidden className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p className="border-t border-border px-3 py-2 text-[11px] text-muted">
            Showing the {Math.min(items.length, NOTIFICATION_PAGE_SIZE)} most recent notifications.
          </p>
        </div>
      ) : null}
    </div>
  );
}
