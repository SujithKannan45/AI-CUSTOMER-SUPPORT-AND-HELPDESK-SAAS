import type { JSX, ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SkeletonText } from '@/components/ui/skeleton';
import type { RagStatusState } from '../use-rag-status';

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }): JSX.Element {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

function vectorStoreLabel(store: 'atlas' | 'inmemory' | null): string {
  if (store === 'atlas') return 'Atlas Vector Search';
  if (store === 'inmemory') return 'In-memory (development)';
  return 'Unavailable';
}

/**
 * Retrieval and indexing status (`GET …/rag/status`).
 *
 * Everything shown is returned by the endpoint — representation facts
 * (provider/model/dimensions/store) and counts of the workspace's indexed
 * passages. When no embedding provider is configured the panel says so instead
 * of implying that indexing or grounded answers are working.
 */
export function AiStatusPanel({ state }: { readonly state: RagStatusState }): JSX.Element {
  const data = state.data;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Retrieval &amp; indexing</CardTitle>
          <CardDescription>How this workspace's knowledge is represented for retrieval.</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={state.refresh} disabled={state.status === 'loading'}>
          Refresh
        </Button>
      </CardHeader>
      <CardBody className="space-y-4">
        {state.status === 'loading' ? (
          <div role="status" aria-live="polite">
            <span className="sr-only">Loading AI indexing status…</span>
            <SkeletonText lines={6} />
          </div>
        ) : state.status === 'error' ? (
          <div className="space-y-3">
            <Alert tone="error" title="Indexing status unavailable">
              {state.error ?? 'The indexing status could not be loaded.'}
            </Alert>
            {state.forbidden ? null : (
              <Button variant="outline" size="sm" onClick={state.refresh}>
                Try again
              </Button>
            )}
          </div>
        ) : data === null ? (
          <p className="text-sm text-muted">No indexing status is available for this workspace.</p>
        ) : (
          <>
            {data.embeddingProvider === null ? (
              <Alert tone="warning" title="Semantic search is not configured">
                This deployment has no embedding provider, so documents cannot be indexed and the
                assistant cannot retrieve workspace knowledge. Configure the deployment's embedding
                provider to enable retrieval.
              </Alert>
            ) : null}

            <dl className="grid gap-3 sm:grid-cols-2">
              <Fact label="Embedding provider">{data.embeddingProvider ?? 'Not configured'}</Fact>
              <Fact label="Embedding model">{data.embeddingModel ?? 'Not configured'}</Fact>
              <Fact label="Vector dimensions">
                {data.embeddingDimensions !== null ? data.embeddingDimensions : 'Unavailable'}
              </Fact>
              <Fact label="Vector store">{vectorStoreLabel(data.vectorStore)}</Fact>
              <Fact label="Indexed passages">
                {data.chunkCounts.total}
                <span className="text-muted"> · {data.chunkCounts.eligible} retrievable</span>
              </Fact>
              <Fact label="Passages by source">
                Articles {data.chunkCounts.bySourceType.KB_ARTICLE} · Documents{' '}
                {data.chunkCounts.bySourceType.DOCUMENT}
              </Fact>
              <Fact label="Embedding state">
                Completed {data.chunkCounts.byEmbeddingStatus.COMPLETED} · Pending{' '}
                {data.chunkCounts.byEmbeddingStatus.PENDING} · Failed{' '}
                {data.chunkCounts.byEmbeddingStatus.FAILED}
              </Fact>
              <Fact label="Sources not retrievable">
                {data.sourcesIneligible.draftArticles} draft articles ·{' '}
                {data.sourcesIneligible.documentsPendingExtraction} documents awaiting text ·{' '}
                {data.sourcesIneligible.documentsFailedExtraction} failed extractions
              </Fact>
            </dl>

            <p className="text-xs leading-5 text-muted">
              Only published articles and documents whose text extraction completed can be indexed.
              A document appearing in the knowledge base does not by itself mean the assistant can
              retrieve it — index it and check the passage counts above.
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
