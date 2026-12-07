import { useEffect, useRef, type JSX } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/feedback/states';
import { messageVariants } from '@/components/common/motion';
import { AttachmentList } from '@/features/shared/attachment-list';
import { cn } from '@/utils/cn.util';
import { downloadBlob } from '@/utils/download.util';
import { formatDateTime } from '@/utils/format-date.util';
import { customerAttachmentService } from '../attachment.service';
import type { CustomerMessage } from '../types';

export interface TicketThreadProps {
  /** Portal slug — used only to build the authorized download path. */
  readonly slug: string;
  readonly messages: readonly CustomerMessage[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
}

/**
 * Customer-visible conversation thread.
 *
 * Only PUBLIC messages ever reach this component: the server excludes INTERNAL
 * notes inside the database query, so there is no internal-note branch, label
 * or fallback here at all — nothing to accidentally render.
 *
 * Messages animate in with the existing framer-motion variants (this component
 * lives in a lazily loaded customer-portal route chunk, so the library stays out
 * of the entry bundle) and reduce to their final state for
 * `prefers-reduced-motion`.
 */
export function TicketThread({
  slug,
  messages,
  hasMore,
  loadingMore,
  onLoadMore,
}: TicketThreadProps): JSX.Element {
  const prefersReducedMotion = useReducedMotion();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [messages.length]);

  if (messages.length === 0) {
    return (
      <EmptyState
        icon={<MessagesSquare aria-hidden className="h-6 w-6" />}
        title="No messages yet"
        message="Add a reply below and the support team will see it here."
      />
    );
  }

  return (
    <div className="space-y-3">
      {hasMore ? (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" onClick={onLoadMore} isLoading={loadingMore}>
            Load more messages
          </Button>
        </div>
      ) : null}

      <div
        role="log"
        aria-label="Messages with the support team"
        aria-live="polite"
        aria-relevant="additions"
        className="space-y-3"
      >
        <AnimatePresence initial={false}>
          {messages.map((message) => {
            const fromCustomer = message.senderType === 'CUSTOMER';
            return (
              <motion.article
                key={message.id}
                variants={messageVariants(prefersReducedMotion === true)}
                initial="hidden"
                animate="visible"
                exit={{ opacity: 0 }}
                className={cn('flex', fromCustomer ? 'justify-end' : 'justify-start')}
                aria-label={`Message from ${message.authorName}`}
              >
                <div
                  className={cn(
                    'max-w-[85%] rounded-xl border px-3 py-2 text-sm shadow-card sm:max-w-[75%]',
                    fromCustomer
                      ? 'border-transparent bg-primary text-primary-foreground'
                      : 'border-border bg-surface-subtle text-foreground',
                  )}
                >
                  <div
                    className={cn(
                      'mb-1 flex flex-wrap items-center gap-1.5 text-[11px]',
                      fromCustomer ? 'text-primary-foreground/80' : 'text-muted',
                    )}
                  >
                    <span className="font-semibold">{fromCustomer ? 'You' : message.authorName}</span>
                    <span aria-hidden>·</span>
                    <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)} UTC</time>
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-6">{message.body}</p>

                  {message.attachments.length > 0 ? (
                    <AttachmentList
                      attachments={message.attachments}
                      tone={fromCustomer ? 'inverted' : 'default'}
                      className={cn(
                        'mt-2 border-t pt-2',
                        fromCustomer ? 'border-primary-foreground/25' : 'border-border',
                      )}
                      onDownload={async (attachment) => {
                        const blob = await customerAttachmentService.download(slug, attachment);
                        downloadBlob(blob, attachment.filename);
                      }}
                    />
                  ) : null}
                </div>
              </motion.article>
            );
          })}
        </AnimatePresence>
      </div>
      <div ref={bottomRef} aria-hidden className="h-px" />
    </div>
  );
}
