import { useCallback, useEffect, useState } from 'react';
import { HttpApiError } from '@/services/http-client.service';
import { inboxService } from './inbox.service';
import type { AttachmentDto } from './types';

/**
 * Ticket-level attachments for one ticket (the files a customer submitted WITH
 * the request). Reply attachments come with their message DTOs instead.
 *
 * `forbidden` is a first-class state: a viewer without `document.view` should see
 * nothing at all rather than a broken panel, and the server is what refuses the
 * request. An empty list is a normal, silent outcome — nothing is fabricated to
 * fill the space.
 */
export interface TicketAttachmentsState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly attachments: readonly AttachmentDto[];
  readonly forbidden: boolean;
  readonly refresh: () => void;
}

export function useTicketAttachments(workspaceId: string, ticketId: string): TicketAttachmentsState {
  const [attachments, setAttachments] = useState<readonly AttachmentDto[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [forbidden, setForbidden] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const refresh = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (workspaceId.length === 0 || ticketId.length === 0) return;
    const controller = new AbortController();
    setStatus('loading');

    void (async () => {
      try {
        const payload = await inboxService.listTicketAttachments(workspaceId, ticketId, controller.signal);
        if (controller.signal.aborted) return;
        setAttachments(payload.items);
        setForbidden(false);
        setStatus('ready');
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiError = error instanceof HttpApiError ? error : null;
        setForbidden(apiError?.isAuthError === true);
        setAttachments([]);
        setStatus('error');
      }
    })();

    return () => controller.abort();
  }, [workspaceId, ticketId, reloadToken]);

  return { status, attachments, forbidden, refresh };
}
