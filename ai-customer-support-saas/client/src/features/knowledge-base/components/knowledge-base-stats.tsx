import type { JSX } from 'react';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { DocumentOverviewState } from '../use-document-overview';

interface StatDefinition {
  readonly key: 'total' | 'completed' | 'processing' | 'pending' | 'failed';
  readonly label: string;
}

const STATS: readonly StatDefinition[] = [
  { key: 'total', label: 'Documents' },
  { key: 'completed', label: 'Completed' },
  { key: 'processing', label: 'Processing' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
];

/**
 * Document counts for the workspace.
 *
 * Each figure is the documents API's own `total` for that filter — a complete
 * server-side count, not a tally of the visible page. While loading the values
 * are skeletons; if any of the reads fails the panel says the counts are
 * unavailable rather than showing a partial (and therefore misleading) set.
 */
export function KnowledgeBaseStats({ overview }: { readonly overview: DocumentOverviewState }): JSX.Element {
  const counts = overview.counts;

  return (
    <section aria-label="Document processing summary" className="space-y-2">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STATS.map((stat) => (
          <Card key={stat.key} className="px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">{stat.label}</p>
            {counts === null ? (
              overview.status === 'error' ? (
                <p className="mt-1.5 text-lg font-semibold text-muted">—</p>
              ) : (
                <Skeleton className="mt-2 h-7 w-12" />
              )
            ) : (
              <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
                {counts[stat.key]}
              </p>
            )}
          </Card>
        ))}
      </div>

      {overview.status === 'error' ? (
        <Alert tone="warning" title="Document counts unavailable">
          The workspace totals could not be loaded, so no figures are shown. The list below is unaffected.
        </Alert>
      ) : (
        <p className="text-xs text-muted">
          Server-side totals across every document in this workspace.
        </p>
      )}
    </section>
  );
}
