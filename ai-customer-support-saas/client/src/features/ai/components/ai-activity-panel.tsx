import type { JSX } from 'react';
import { Alert } from '@/components/ui/alert';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { AiActivityState } from '../use-ai-activity';

interface Metric {
  readonly key:
    | 'requests'
    | 'answered'
    | 'abstained'
    | 'failed'
    | 'citationBackedAnswers'
    | 'humanHandoffs';
  readonly label: string;
}

const METRICS: readonly Metric[] = [
  { key: 'requests', label: 'AI requests' },
  { key: 'answered', label: 'Answered' },
  { key: 'abstained', label: 'Abstained' },
  { key: 'failed', label: 'Failed' },
  { key: 'citationBackedAnswers', label: 'Citation-backed answers' },
  { key: 'humanHandoffs', label: 'Human handoffs' },
];

/**
 * AI activity over the last 30 days.
 *
 * The figures are the analytics overview's `ai` block verbatim — the only
 * backend read that reports agent outcomes. They are window-scoped (the server
 * labels the period), so this panel states the window rather than presenting the
 * numbers as lifetime totals. AI escalations are shown separately from human
 * handoffs because they are different counters on the server.
 */
export function AiActivityPanel({
  state,
  escalations,
}: {
  readonly state: AiActivityState;
  /** `ai.aiEscalations` from the same overview payload, when loaded. */
  readonly escalations: number | null;
}): JSX.Element {
  const metrics = state.metrics;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>AI activity</CardTitle>
          <CardDescription>Agent outcomes recorded in the last 30 days (UTC).</CardDescription>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        {state.status === 'loading' ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-hidden>
            {METRICS.map((metric) => (
              <div key={metric.key} className="rounded-lg border border-border px-3 py-2.5">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="mt-2 h-6 w-10" />
              </div>
            ))}
          </div>
        ) : state.status === 'error' || metrics === null ? (
          <Alert tone="warning" title="AI activity unavailable">
            {state.status === 'error'
              ? 'The analytics service could not load AI outcomes for this workspace. Use Refresh to try again.'
              : 'Analytics access is required to read AI outcomes for this workspace.'}
          </Alert>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {METRICS.map((metric) => (
                <div key={metric.key} className="rounded-lg border border-border px-3 py-2.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                    {metric.label}
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                    {metrics[metric.key]}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted">
              {escalations !== null
                ? `${escalations} AI-triggered escalations in the same window. `
                : ''}
              Counts come from the workspace analytics API; they are not stored by this page.
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
