import { useCallback, useEffect, useState, type JSX } from 'react';
import { useParams } from 'react-router-dom';
import { Bell, BellOff, CheckCheck, RotateCw } from 'lucide-react';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { customerTicketPath } from '@/app/routes/route-paths';
import { customerNotificationService } from '@/features/customer-portal/customer-notification.service';
import { useCustomerNotificationStore } from '@/features/customer-portal/customer-notification.store';
import {
  CUSTOMER_NOTIFICATION_PAGE_SIZE,
  type CustomerNotification,
  type CustomerNotificationPreferences,
} from '@/features/customer-portal/types';
import { cn } from '@/utils/cn.util';
import { formatDateTime } from '@/utils/format-date.util';

type LoadStatus = 'loading' | 'ready' | 'error';

/**
 * Customer notification centre (Prompt 28).
 *
 * Two real surfaces, both self-scoped by the portal access token:
 * - the inbox (newest first, server-paginated) with unread states, per-item
 *   mark-as-read, mark-all-read and a link to the related request;
 * - the channel preferences for public staff replies.
 *
 * There is no polling and no invented count: the badge and the list come from
 * the server, and a failure is shown as a failure with a retry. Account-security
 * email is explicitly out of scope of these switches, and the copy says so.
 */
export function CustomerNotificationsPage(): JSX.Element {
  const { workspaceSlug = '' } = useParams<{ workspaceSlug: string }>();
  const setStoreUnreadCount = useCustomerNotificationStore((state) => state.setUnreadCount);

  const [reloadToken, setReloadToken] = useState(0);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [items, setItems] = useState<readonly CustomerNotification[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<readonly string[]>([]);
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  const [preferences, setPreferences] = useState<CustomerNotificationPreferences | null>(null);
  const [preferencesStatus, setPreferencesStatus] = useState<LoadStatus>('loading');
  const [savingKey, setSavingKey] = useState<'inAppEnabled' | 'emailEnabled' | null>(null);
  const [preferencesMessage, setPreferencesMessage] = useState<string | null>(null);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  // ── Inbox (page 1) ────────────────────────────────────────────────────────
  useEffect(() => {
    if (workspaceSlug.length === 0) return;
    const controller = new AbortController();
    setStatus('loading');
    setError(null);

    customerNotificationService
      .list(workspaceSlug, 1, CUSTOMER_NOTIFICATION_PAGE_SIZE, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setItems(payload.items);
        setPage(payload.page);
        setHasMore(payload.hasMore);
        setUnreadCount(payload.unreadCount);
        setStoreUnreadCount(workspaceSlug, payload.unreadCount);
        setStatus('ready');
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setStatus('error');
        setError(
          cause instanceof Error && cause.message.length > 0
            ? cause.message
            : 'Your notifications could not be loaded.',
        );
      });

    return () => controller.abort();
  }, [workspaceSlug, reloadToken, setStoreUnreadCount]);

  // ── Preferences ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (workspaceSlug.length === 0) return;
    const controller = new AbortController();
    setPreferencesStatus('loading');

    customerNotificationService
      .getPreferences(workspaceSlug, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setPreferences(payload.preferences);
        setPreferencesStatus('ready');
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setPreferencesStatus('error');
        setPreferencesError(
          cause instanceof Error && cause.message.length > 0
            ? cause.message
            : 'Your notification preferences could not be loaded.',
        );
      });

    return () => controller.abort();
  }, [workspaceSlug]);

  async function loadMore(): Promise<void> {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await customerNotificationService.list(
        workspaceSlug,
        page + 1,
        CUSTOMER_NOTIFICATION_PAGE_SIZE,
      );
      setItems((current) => [...current, ...next.items]);
      setPage(next.page);
      setHasMore(next.hasMore);
      setUnreadCount(next.unreadCount);
      setStoreUnreadCount(workspaceSlug, next.unreadCount);
    } catch {
      setActionError('More notifications could not be loaded.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function markRead(notification: CustomerNotification): Promise<void> {
    if (notification.readAt !== null) return;
    setPendingIds((current) => [...current, notification.id]);
    setActionError(null);
    try {
      const payload = await customerNotificationService.markRead(
        workspaceSlug,
        notification.id,
      );
      setItems((current) =>
        current.map((item) => (item.id === notification.id ? payload.notification : item)),
      );
      // Computed outside the updater: writing to the shared store inside a
      // state updater would update the layout while this page renders.
      const nextUnreadCount = Math.max(0, unreadCount - 1);
      setUnreadCount(nextUnreadCount);
      setStoreUnreadCount(workspaceSlug, nextUnreadCount);
    } catch {
      setActionError('That notification could not be marked as read.');
    } finally {
      setPendingIds((current) => current.filter((id) => id !== notification.id));
    }
  }

  async function markAllRead(): Promise<void> {
    if (isMarkingAll) return;
    setIsMarkingAll(true);
    setActionError(null);
    try {
      await customerNotificationService.markAllRead(workspaceSlug);
      const readAt = new Date().toISOString();
      setItems((current) =>
        current.map((item) => (item.readAt === null ? { ...item, readAt } : item)),
      );
      setUnreadCount(0);
      setStoreUnreadCount(workspaceSlug, 0);
    } catch {
      setActionError('Your notifications could not be marked as read.');
    } finally {
      setIsMarkingAll(false);
    }
  }

  async function savePreference(
    key: 'inAppEnabled' | 'emailEnabled',
    value: boolean,
  ): Promise<void> {
    if (savingKey !== null) return;
    setSavingKey(key);
    setPreferencesMessage(null);
    setPreferencesError(null);
    try {
      const payload = await customerNotificationService.updatePreferences(workspaceSlug, {
        [key]: value,
      });
      setPreferences(payload.preferences);
      setPreferencesMessage('Preferences saved.');
    } catch {
      setPreferencesError('Your preferences could not be saved. Please try again.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <PageTransition className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Notifications
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted">
            Replies from the support team, newest first.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            isLoading={status === 'loading'}
            leftIcon={<RotateCw aria-hidden className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void markAllRead();
            }}
            isLoading={isMarkingAll}
            disabled={isMarkingAll || unreadCount === 0}
            leftIcon={<CheckCheck aria-hidden className="h-3.5 w-3.5" />}
          >
            Mark all read
          </Button>
        </div>
      </header>

      <p className="text-xs text-muted" aria-live="polite">
        {status === 'ready'
          ? unreadCount === 0
            ? 'You have no unread notifications.'
            : `${String(unreadCount)} unread notification${unreadCount === 1 ? '' : 's'}.`
          : status === 'loading'
            ? 'Loading your notifications…'
            : 'Notifications unavailable.'}
      </p>

      {actionError !== null ? <Alert tone="error">{actionError}</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <section aria-label="Your notifications" className="lg:col-span-2">
          {status === 'error' ? (
            <ErrorState
              title="Notifications could not be loaded"
              message={error ?? undefined}
              onRetry={refresh}
            />
          ) : status === 'loading' ? (
            <div role="status" aria-live="polite" className="space-y-2">
              <span className="sr-only">Loading your notifications…</span>
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-border bg-surface">
              <EmptyState
                icon={<BellOff aria-hidden className="h-6 w-6" />}
                title="No notifications yet"
                message="When a support agent replies to one of your requests, it appears here."
              />
            </div>
          ) : (
            <div className="space-y-3">
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                {items.map((notification) => {
                  const unread = notification.readAt === null;
                  return (
                    <li
                      key={notification.id}
                      className={cn(
                        'flex items-start gap-2 px-3 py-3 sm:px-4',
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
                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            'text-sm leading-5 text-foreground',
                            unread ? 'font-semibold' : 'font-medium',
                          )}
                        >
                          {notification.title}
                        </p>
                        <p className="mt-0.5 line-clamp-3 break-words text-xs leading-5 text-muted">
                          {notification.body}
                        </p>
                        <p className="mt-1 text-[11px] text-muted">
                          <time dateTime={notification.createdAt}>
                            {formatDateTime(notification.createdAt)}
                          </time>{' '}
                          UTC · {unread ? 'Unread' : 'Read'}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <ButtonLink
                            to={customerTicketPath(workspaceSlug, notification.entityId)}
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              void markRead(notification);
                            }}
                          >
                            View request
                          </ButtonLink>
                          {unread ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              isLoading={pendingIds.includes(notification.id)}
                              onClick={() => {
                                void markRead(notification);
                              }}
                            >
                              Mark as read
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {hasMore ? (
                <div className="flex justify-center">
                  <Button
                    variant="outline"
                    size="sm"
                    isLoading={loadingMore}
                    onClick={() => {
                      void loadMore();
                    }}
                  >
                    Load older notifications
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Notification preferences</CardTitle>
                <CardDescription>How we tell you about public replies.</CardDescription>
              </div>
            </CardHeader>
            <CardBody className="space-y-4">
              {preferencesStatus === 'loading' ? (
                <div role="status" aria-live="polite" className="space-y-3">
                  <span className="sr-only">Loading your preferences…</span>
                  <Skeleton className="h-10" />
                  <Skeleton className="h-10" />
                </div>
              ) : preferencesStatus === 'error' || preferences === null ? (
                <Alert tone="error">
                  {preferencesError ?? 'Your notification preferences could not be loaded.'}
                </Alert>
              ) : (
                <>
                  <Switch
                    label="In-app notifications"
                    description="Show new staff replies in this portal."
                    checked={preferences.inAppEnabled}
                    disabled={savingKey !== null}
                    onCheckedChange={(value) => {
                      void savePreference('inAppEnabled', value);
                    }}
                  />
                  <Switch
                    label="Email notifications"
                    description="Email me when a support agent replies publicly to my request."
                    checked={preferences.emailEnabled}
                    disabled={savingKey !== null}
                    onCheckedChange={(value) => {
                      void savePreference('emailEnabled', value);
                    }}
                  />
                  <p className="flex items-start gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-xs leading-5 text-muted">
                    <Bell aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Account emails — email verification, password resets and password-change notices —
                    are always sent and are not controlled by these switches.
                  </p>
                  {preferencesMessage !== null ? (
                    <p role="status" aria-live="polite" className="text-xs text-success">
                      {preferencesMessage}
                    </p>
                  ) : null}
                  {preferencesError !== null && preferencesStatus === 'ready' ? (
                    <p role="status" className="text-xs text-danger">
                      {preferencesError}
                    </p>
                  ) : null}
                </>
              )}
            </CardBody>
          </Card>

          <p className="rounded-xl border border-border bg-surface-subtle px-3 py-3 text-xs leading-5 text-muted">
            Notifications only ever mention your own requests. Internal staff notes are never included
            in notifications or reply emails.
          </p>
        </aside>
      </div>
    </PageTransition>
  );
}
