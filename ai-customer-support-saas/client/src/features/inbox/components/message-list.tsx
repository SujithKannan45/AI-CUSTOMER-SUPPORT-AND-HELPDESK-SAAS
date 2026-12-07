import { useEffect, useRef, type JSX } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Lock, MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/feedback/states';
import { messageVariants } from '@/components/common/motion';
import { AttachmentList } from '@/features/shared/attachment-list';
import { cn } from '@/utils/cn.util';
import { downloadBlob } from '@/utils/download.util';
import { formatDateTime } from '@/utils/format-date.util';
import { inboxService } from '../inbox.service';
import { senderLabel } from '../labels';
import type { MessageDto } from '../types';

export interface MessageListProps {
  /** Workspace routing input for the authorized attachment download. */
  readonly workspaceId: string;
  readonly messages: readonly MessageDto[];
  readonly currentUserId: string | null;
  readonly hasEarlier: boolean;
  readonly loadingEarlier: boolean;
  readonly onLoadEarlier: () => void;
}

/**
 * Chronological message thread.
 *
 * Privacy is a rendering rule as well as a server rule: `INTERNAL` notes are
 * visually distinct and labelled “Internal note · staff only”, and the backend
 * never returns them to a role without `conversation.reply` in the first place
 * (the exclusion happens inside the query). Message bodies are rendered as text
 * nodes — HTML in a message can never execute.
 *
 * New messages animate in through `AnimatePresence` (a short fade/rise), which
 * also gives the exit path for a message that is removed by a refresh. Reduced
 * motion users get the same DOM without transforms.
 */
export function MessageList({
  workspaceId,
  messages,
  currentUserId,
  hasEarlier,
  loadingEarlier,
  onLoadEarlier,
}: MessageListProps): JSX.Element {
  const prefersReducedMotion = useReducedMotion();
  const bottomRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view. `scrollIntoView` is optional so jsdom and
  // older engines simply skip it; nothing depends on scrolling succeeding.
  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [messages.length]);

  if (messages.length === 0) {
    return (
      <div className="px-3">
        <EmptyState
          icon={<MessagesSquare aria-hidden className="h-6 w-6" />}
          title="No messages yet"
          message="Nothing has been said in this conversation. Send the first reply below."
        />
      </div>
    );
  }

  return (
    <div className="space-y-3 px-3 py-3">
      {hasEarlier ? (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" onClick={onLoadEarlier} isLoading={loadingEarlier}>
            Load earlier messages
          </Button>
        </div>
      ) : null}

      <div
        role="log"
        aria-label="Conversation messages"
        aria-live="polite"
        aria-relevant="additions"
        className="space-y-3"
      >
        <AnimatePresence initial={false}>
          {messages.map((message) => {
            const internal = message.visibility === 'INTERNAL';
            const fromAgent = message.senderType === 'AGENT';
            const own = currentUserId !== null && message.senderId === currentUserId;

            return (
              <motion.article
                key={message.id}
                variants={messageVariants(prefersReducedMotion === true)}
                initial="hidden"
                animate="visible"
                exit={{ opacity: 0 }}
                className={cn('flex', fromAgent ? 'justify-end' : 'justify-start')}
                aria-label={`${internal ? 'Internal note' : 'Message'} from ${senderLabel(message, currentUserId)}`}
              >
                <div
                  className={cn(
                    'max-w-[85%] rounded-xl border px-3 py-2 text-sm shadow-card sm:max-w-[75%]',
                    internal
                      ? 'border-dashed border-warning/50 bg-warning-soft text-foreground'
                      : fromAgent
                        ? 'border-transparent bg-primary text-primary-foreground'
                        : 'border-border bg-surface-subtle text-foreground',
                  )}
                >
                  <div
                    className={cn(
                      'mb-1 flex flex-wrap items-center gap-1.5 text-[11px]',
                      internal
                        ? 'text-warning-strong'
                        : fromAgent
                          ? 'text-primary-foreground/80'
                          : 'text-muted',
                    )}
                  >
                    <span className="font-semibold">{senderLabel(message, currentUserId)}</span>
                    {own ? <span className="sr-only"> (you)</span> : null}
                    <span aria-hidden>·</span>
                    <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)} UTC</time>
                    {internal ? (
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Lock aria-hidden className="h-3 w-3" />
                        Internal note · staff only
                      </span>
                    ) : null}
                  </div>

                  <p className="whitespace-pre-wrap break-words leading-6">{message.body}</p>

                  {message.attachments.length > 0 ? (
                    <AttachmentList
                      attachments={message.attachments}
                      tone={internal || !fromAgent ? 'default' : 'inverted'}
                      label={internal ? 'Internal attachments · staff only' : 'Attachments'}
                      className={cn(
                        'mt-2 border-t pt-2',
                        internal || !fromAgent ? 'border-border' : 'border-primary-foreground/25',
                      )}
                      onDownload={async (attachment) => {
                        const blob = await inboxService.downloadAttachment(workspaceId, attachment.id);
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
