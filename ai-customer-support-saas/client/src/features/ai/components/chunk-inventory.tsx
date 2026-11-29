import { useState, type JSX } from 'react';
import { Database, Layers, Trash2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pagination } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { SkeletonTable } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { formatDateTime } from '@/utils/format-date.util';
import { describeMutationError } from '@/features/shared/errors';
import { ragService } from '../rag.service';
import {
  RAG_CHUNK_PAGE_SIZE,
  type RagChunkDto,
  type RagChunkSourceType,
  type RagEmbeddingStatus,
} from '../types';
import { useRagChunks } from '../use-rag-chunks';

const EMBEDDING_META: Record<RagEmbeddingStatus, { readonly label: string; readonly tone: BadgeTone }> = {
  PENDING: { label: 'Embedding pending', tone: 'neutral' },
  COMPLETED: { label: 'Embedded', tone: 'success' },
  FAILED: { label: 'Embedding failed', tone: 'danger' },
};

function sourceLabel(chunk: RagChunkDto): string {
  return chunk.sourceType === 'KB_ARTICLE' ? 'Knowledge-base article' : 'Document';
}

export interface ChunkInventoryProps {
  readonly workspaceId: string;
  /** `rag.index`: purge actions. */
  readonly canIndex: boolean;
  /** Bumped by the page's Refresh so the inventory re-reads. */
  readonly refreshToken: number;
  /** Tells the page the index changed (status counts must refresh too). */
  readonly onIndexChanged: () => void;
}

/**
 * Indexed passage inventory (`GET …/rag/chunks`).
 *
 * Server-side pagination and filters (`sourceType`, `embeddingStatus`). The DTO
 * contains no passage text and no vectors, so nothing internal is exposed here.
 * Purging removes the indexed passages of ONE source — it does not delete the
 * source document or article (the confirm copy says so), and the source can be
 * indexed again from the knowledge base.
 */
export function ChunkInventory({
  workspaceId,
  canIndex,
  refreshToken,
  onIndexChanged,
}: ChunkInventoryProps): JSX.Element {
  const { toast } = useToast();
  const [sourceType, setSourceType] = useState<RagChunkSourceType | ''>('');
  const [embeddingStatus, setEmbeddingStatus] = useState<RagEmbeddingStatus | ''>('');
  const [page, setPage] = useState(1);
  const [purging, setPurging] = useState<RagChunkDto | null>(null);
  const [isPurging, setIsPurging] = useState(false);

  const chunks = useRagChunks({
    workspaceId,
    enabled: true,
    filters: { sourceType, embeddingStatus, page, limit: RAG_CHUNK_PAGE_SIZE },
    refreshToken,
  });

  const data = chunks.data;
  const isFiltered = sourceType !== '' || embeddingStatus !== '';

  async function purgeSource(): Promise<void> {
    if (purging === null || isPurging) return;
    const target = purging;
    setIsPurging(true);
    try {
      const result = await ragService.purgeSource(workspaceId, target.sourceType, target.sourceId);
      toast({
        title: 'Removed from the AI index',
        description: `${result.chunksRemoved} ${result.chunksRemoved === 1 ? 'passage' : 'passages'} removed. The source itself was not deleted.`,
        tone: 'success',
      });
      setPurging(null);
      setPage(1);
      chunks.refresh();
      onIndexChanged();
    } catch (error) {
      toast({
        title: 'Could not remove indexed content',
        description: describeMutationError(error, {
          fallback: 'The indexed passages could not be removed. Please try again.',
        }),
        tone: 'error',
      });
    } finally {
      setIsPurging(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Indexed passages</CardTitle>
          <CardDescription>
            The retrieval units built from this workspace's knowledge. Passage text and vectors stay
            server-side.
          </CardDescription>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter indexed passages by source type"
            value={sourceType}
            onChange={(event) => {
              const value = event.target.value;
              setSourceType(value === 'KB_ARTICLE' || value === 'DOCUMENT' ? value : '');
              setPage(1);
            }}
            className="w-full sm:w-52"
          >
            <option value="">All source types</option>
            <option value="KB_ARTICLE">Knowledge-base articles</option>
            <option value="DOCUMENT">Documents</option>
          </Select>

          <Select
            aria-label="Filter indexed passages by embedding status"
            value={embeddingStatus}
            onChange={(event) => {
              const value = event.target.value;
              setEmbeddingStatus(
                value === 'PENDING' || value === 'COMPLETED' || value === 'FAILED' ? value : '',
              );
              setPage(1);
            }}
            className="w-full sm:w-48"
          >
            <option value="">All embedding states</option>
            <option value="COMPLETED">Embedded</option>
            <option value="PENDING">Embedding pending</option>
            <option value="FAILED">Embedding failed</option>
          </Select>

          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={() => {
              setSourceType('');
              setEmbeddingStatus('');
              setPage(1);
            }}>
              Reset
            </Button>
          ) : null}

          <p className="ml-auto text-xs text-muted" aria-live="polite">
            {data !== null
              ? `${data.total} ${data.total === 1 ? 'passage' : 'passages'}${isFiltered ? ' matching your filters' : ''}`
              : chunks.status === 'error'
                ? 'Passages could not be loaded'
                : 'Loading passages…'}
            {chunks.status === 'refreshing' ? ' · Refreshing…' : ''}
          </p>
        </div>

        {chunks.status === 'error' ? (
          <div className="space-y-2">
            <Alert tone="error" title="Indexed passages unavailable">
              {chunks.error ?? 'The indexed passages could not be loaded.'}
            </Alert>
            {chunks.forbidden ? null : (
              <Button variant="outline" size="sm" onClick={chunks.refresh}>
                Try again
              </Button>
            )}
          </div>
        ) : data === null ? (
          <SkeletonTable rows={5} columns={5} />
        ) : data.items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center">
            <Database aria-hidden className="mx-auto h-6 w-6 text-muted" />
            <p className="mt-2 text-sm font-medium text-foreground">
              {isFiltered ? 'No passages match' : 'Nothing is indexed yet'}
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">
              {isFiltered
                ? 'Clear the filters to see the whole index.'
                : 'Index a document from the knowledge base, or publish an article, to create retrieval passages.'}
            </p>
          </div>
        ) : (
          <>
            <Table caption="Indexed retrieval passages in this workspace">
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Passage</TableHead>
                  <TableHead>Embedding</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Updated</TableHead>
                  {canIndex ? <TableHead className="text-right">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((chunk) => {
                  const meta = EMBEDDING_META[chunk.embeddingStatus];
                  return (
                    <TableRow key={chunk.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Layers aria-hidden className="h-3.5 w-3.5 text-muted" />
                          <span className="text-sm">{sourceLabel(chunk)}</span>
                        </div>
                        <span className="text-xs text-muted">#{chunk.sourceId.slice(-6)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted">
                        #{chunk.chunkIndex}
                        <span className="text-xs"> · {chunk.textLength} chars</span>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <Badge tone={meta.tone} dot>
                            {meta.label}
                          </Badge>
                          {chunk.sourceEligible ? null : (
                            <Badge tone="warning" appearance="outline">
                              Not retrievable
                            </Badge>
                          )}
                          {chunk.embeddingError !== null ? (
                            <p
                              className="max-w-52 truncate text-[11px] leading-4 text-danger"
                              title={chunk.embeddingError.message}
                            >
                              {chunk.embeddingError.message}
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted">
                        {chunk.embeddingModel ?? '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted">
                        {formatDateTime(chunk.updatedAt)}
                      </TableCell>
                      {canIndex ? (
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setPurging(chunk);
                            }}
                            aria-label={`Remove indexed passages for this ${chunk.sourceType === 'KB_ARTICLE' ? 'article' : 'document'}`}
                            leftIcon={<Trash2 aria-hidden className="h-3.5 w-3.5" />}
                          >
                            Remove
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <Pagination
              page={data.page}
              pageSize={data.limit}
              total={data.total}
              onPageChange={setPage}
              disabled={chunks.status === 'refreshing'}
              itemLabel="passages"
            />
          </>
        )}
      </CardBody>

      <ConfirmDialog
        open={purging !== null}
        title="Remove this source from the AI index?"
        confirmLabel="Remove passages"
        isConfirming={isPurging}
        onConfirm={() => {
          void purgeSource();
        }}
        onCancel={() => {
          setPurging(null);
        }}
      >
        <p className="text-sm leading-6 text-foreground">
          Every indexed passage for this {purging?.sourceType === 'KB_ARTICLE' ? 'article' : 'document'} will
          be deleted from the workspace's retrieval index. The source itself is not deleted, and it can
          be indexed again later.
        </p>
      </ConfirmDialog>
    </Card>
  );
}
