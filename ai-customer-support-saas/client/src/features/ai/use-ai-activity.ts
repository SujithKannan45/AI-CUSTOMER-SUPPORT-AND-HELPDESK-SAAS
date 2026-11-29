import { useEffect, useRef, useState } from 'react';
import { analyticsService } from '@/features/analytics/analytics.service';
import type { OverviewPayload } from '@/features/analytics/types';

export type AiActivityStatus = 'unavailable' | 'loading' | 'ready' | 'error';

export type AiActivityMetrics = OverviewPayload['ai'];

export interface AiActivityState {
  readonly status: AiActivityStatus;
  readonly metrics: AiActivityMetrics | null;
}

/**
 * AI activity for the workspace, over the last 30 days.
 *
 * There is no dedicated AI-usage endpoint: the one backend read that reports
 * agent outcomes is `GET …/analytics/overview` → `ai` (counts of answered,
 * abstained, failed and citation-backed requests, plus AI-created escalations
 * and human handoffs). Those counts are window-scoped, which is why the surface
 * labels them with the period instead of presenting them as lifetime totals.
 *
 * The read requires `analytics.view` (owner/admin), so the caller gates it with
 * the UI permission mirror and no request is fired for other roles.
 */
export function useAiActivity({
  workspaceId,
  enabled,
  refreshToken = 0,
}: {
  readonly workspaceId: string | null;
  readonly enabled: boolean;
  readonly refreshToken?: number;
}): AiActivityState {
  const [state, setState] = useState<AiActivityState>({ status: 'unavailable', metrics: null });
  const requestSeq = useRef(0);

  useEffect(() => {
    if (workspaceId === null || !enabled) {
      requestSeq.current += 1;
      setState({ status: 'unavailable', metrics: null });
      return;
    }

    const seq = ++requestSeq.current;
    const controller = new AbortController();

    setState({ status: 'loading', metrics: null });

    void (async () => {
      try {
        const payload = await analyticsService.getOverview(
          workspaceId,
          { range: '30d' },
          controller.signal,
        );
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        setState({ status: 'ready', metrics: payload.ai });
      } catch {
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        // A 403 or transport failure is reported as unavailable — no metric is
        // substituted from another source.
        setState({ status: 'error', metrics: null });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [workspaceId, enabled, refreshToken]);

  return state;
}
