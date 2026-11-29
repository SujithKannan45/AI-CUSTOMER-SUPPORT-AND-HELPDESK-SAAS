import { useEffect, useState, type JSX } from 'react';
import { BookOpen, Building2, Lock, Plus, RefreshCw, Upload } from 'lucide-react';
import { PageHeader } from '@/components/common/page-header';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pagination } from '@/components/ui/pagination';
import { SkeletonTable } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useDebounce } from '@/hooks/use-debounce';
import { roleCan } from '@/features/access/workspace-permissions';
import { RAG_SKIP_REASON_LABELS } from '@/features/ai/types';
import { ragService } from '@/features/ai/rag.service';
import { documentService } from '@/features/knowledge-base/document.service';
import { DocumentDetailDialog } from '@/features/knowledge-base/components/document-detail-dialog';
import { DocumentTable } from '@/features/knowledge-base/components/document-table';
import { DocumentUploadDialog } from '@/features/knowledge-base/components/document-upload-dialog';
import { KnowledgeBaseFilters } from '@/features/knowledge-base/components/knowledge-base-filters';
import { KnowledgeBaseStats } from '@/features/knowledge-base/components/knowledge-base-stats';
import { useDocumentOverview } from '@/features/knowledge-base/use-document-overview';
import { useDocuments } from '@/features/knowledge-base/use-documents';
import {
  DOCUMENT_PAGE_SIZE,
  type DocumentDto,
  type DocumentExtractionStatus,
  type DocumentStatus,
  type DocumentSummaryDto,
} from '@/features/knowledge-base/types';
import { describeMutationError } from '@/features/shared/errors';
import { useActiveWorkspace } from '@/features/workspace/use-workspace';
import { HttpApiError } from '@/services/http-client.service';
import { downloadBlob } from '@/utils/download.util';

function countLabel(total: number): string {
  return `${total} ${total === 1 ? 'document' : 'documents'}`;
}

function mutationMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpApiError && error.status === 503) return error.message;
  return describeMutationError(error, { fallback });
}

/**
 * Knowledge base — document/source management (Prompt 24).
 *
 * Everything on this page is read from or written to the Prompt 12 document and
 * Prompt 13 RAG endpoints for the ACTIVE workspace:
 *
 *   GET    …/files                      list (server search/filter/pagination)
 *   GET    …/files/:fileId              detail (metadata + extracted text)
 *   GET    …/files/:fileId/download     authenticated bytes
 *   POST   …/files                      multipart upload
 *   POST   …/files/:fileId/reprocess    re-arm text extraction
 *   DELETE …/files/:fileId              purge file + extracted text
 *   POST   …/rag/documents/:fileId/index  index for retrieval
 *
 * Roles without `document.view` (viewer) see an explanation and no request is
 * fired. Upload/reprocess/delete require `document.manage`; AI indexing requires
 * `rag.index` (owner/admin). The server re-authorizes every request.
 */
export function KnowledgeBasePage(): JSX.Element {
  const { workspace, role } = useActiveWorkspace();
  const { toast } = useToast();
  const workspaceId = workspace?.id ?? null;

  const canViewDocuments = roleCan(role, 'document.view');
  const canManage = roleCan(role, 'document.manage');
  const canIndex = roleCan(role, 'rag.index');

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [status, setStatus] = useState<DocumentStatus | ''>('');
  const [extractionStatus, setExtractionStatus] = useState<DocumentExtractionStatus | ''>('');
  const [page, setPage] = useState(1);
  const [refreshToken, setRefreshToken] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [detailDocument, setDetailDocument] = useState<DocumentSummaryDto | null>(null);
  const [deleting, setDeleting] = useState<DocumentSummaryDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const list = useDocuments({
    workspaceId,
    enabled: canViewDocuments,
    filters: { search: debouncedSearch, status, extractionStatus, page, limit: DOCUMENT_PAGE_SIZE },
    refreshToken,
  });
  const overview = useDocumentOverview({
    workspaceId,
    enabled: canViewDocuments,
    refreshToken,
  });

  // The page's filters and open dialogs describe one tenant's records; a
  // workspace switch must not carry them into the next tenant's view.
  useEffect(() => {
    setSearch('');
    setStatus('');
    setExtractionStatus('');
    setPage(1);
    setDetailDocument(null);
    setDeleting(null);
  }, [workspaceId]);

  const isFiltered = debouncedSearch.length > 0 || status !== '' || extractionStatus !== '';
  const data = list.data;

  function reload(): void {
    setRefreshToken((token) => token + 1);
  }

  function resetFilters(): void {
    setSearch('');
    setStatus('');
    setExtractionStatus('');
    setPage(1);
  }

  async function downloadDocument(document: DocumentSummaryDto): Promise<void> {
    if (workspaceId === null) return;
    try {
      const blob = await documentService.download(workspaceId, document.id);
      downloadBlob(blob, document.originalFilename);
    } catch (error) {
      toast({
        title: 'Download failed',
        description: mutationMessage(error, 'The file could not be downloaded. Please try again.'),
        tone: 'error',
      });
    }
  }

  async function reprocessDocument(document: DocumentSummaryDto): Promise<void> {
    if (workspaceId === null || busyId !== null) return;
    setBusyId(document.id);
    try {
      await documentService.reprocess(workspaceId, document.id);
      toast({
        title: 'Extraction restarted',
        description: `${document.originalFilename} is queued for text extraction.`,
        tone: 'info',
      });
      reload();
    } catch (error) {
      toast({
        title: 'Could not reprocess',
        description: mutationMessage(error, 'Text extraction could not be restarted. Please try again.'),
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function indexDocument(document: DocumentSummaryDto): Promise<void> {
    if (workspaceId === null || busyId !== null) return;
    setBusyId(document.id);
    try {
      const result = await ragService.indexDocument(workspaceId, document.id);
      if (result.outcome === 'INDEXED') {
        toast({
          title: 'Indexed for AI',
          description:
            `${result.chunksIndexed} passages indexed, ${result.chunksReused} reused.` +
            (result.embeddingFailures > 0 ? ` ${result.embeddingFailures} embeddings failed.` : ''),
          tone: result.embeddingFailures > 0 ? 'warning' : 'success',
        });
      } else if (result.outcome === 'UNCHANGED') {
        toast({
          title: 'Already indexed',
          description: 'The indexed content already matches this document.',
          tone: 'info',
        });
      } else {
        toast({
          title: 'Not indexed',
          description:
            result.skipReason !== undefined
              ? RAG_SKIP_REASON_LABELS[result.skipReason]
              : 'This document cannot be indexed in its current state.',
          tone: 'warning',
        });
      }
      reload();
    } catch (error) {
      toast({
        title: 'Could not index document',
        description: mutationMessage(
          error,
          'The document could not be indexed. Please try again.',
        ),
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function deleteDocument(): Promise<void> {
    if (workspaceId === null || deleting === null || isDeleting) return;
    const target = deleting;
    setIsDeleting(true);
    try {
      await documentService.remove(workspaceId, target.id);
      toast({
        title: 'Document deleted',
        description: `${target.originalFilename} and its extracted text were removed.`,
        tone: 'success',
      });
      if (detailDocument?.id === target.id) setDetailDocument(null);
      setDeleting(null);
      reload();
    } catch (error) {
      toast({
        title: 'Could not delete document',
        description: mutationMessage(error, 'The document could not be deleted. Please try again.'),
        tone: 'error',
      });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <PageTransition className="space-y-4">
      <PageHeader
        breadcrumbs={[{ label: 'Knowledge' }, { label: 'Knowledge base' }]}
        title="Knowledge base"
        description="Documents the AI assistant can learn from. Search, processing state and pagination run against the document API for the current workspace."
        actions={
          canViewDocuments ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={reload}
                disabled={list.status === 'loading' || list.status === 'refreshing'}
                leftIcon={<RefreshCw aria-hidden className="h-3.5 w-3.5" />}
              >
                Refresh
              </Button>
              {canManage ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setUploadOpen(true);
                  }}
                  leftIcon={<Plus aria-hidden className="h-3.5 w-3.5" />}
                >
                  Upload document
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {workspace === null ? (
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={<Building2 aria-hidden className="h-6 w-6" />}
            title="No workspace selected"
            message="Choose a workspace to see its knowledge base."
          />
        </div>
      ) : !canViewDocuments ? (
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={<Lock aria-hidden className="h-6 w-6 text-warning" />}
            title="Knowledge base access required"
            message="Your role cannot read documents in this workspace. Ask a workspace administrator for access."
          />
        </div>
      ) : (
        <>
          <KnowledgeBaseStats overview={overview} />

          <div className="space-y-3 rounded-xl border border-border bg-surface px-3 py-3">
            <KnowledgeBaseFilters
              search={search}
              onSearchChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              status={status}
              onStatusChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              extractionStatus={extractionStatus}
              onExtractionStatusChange={(value) => {
                setExtractionStatus(value);
                setPage(1);
              }}
              isFiltered={isFiltered}
              onReset={resetFilters}
              disabled={list.status === 'loading'}
            />
            <p className="text-xs text-muted" aria-live="polite">
              {data !== null
                ? `${countLabel(data.total)}${isFiltered ? ' matching your filters' : ''}`
                : list.status === 'error'
                  ? 'Documents could not be loaded'
                  : 'Loading documents…'}
              {list.status === 'refreshing' ? ' · Refreshing…' : ''}
            </p>
          </div>

          {list.status === 'error' ? (
            list.forbidden ? (
              <div className="rounded-xl border border-border bg-surface">
                <EmptyState
                  icon={<Lock aria-hidden className="h-6 w-6 text-warning" />}
                  title="Document access required"
                  message="Your role cannot read documents in this workspace. Ask a workspace administrator for access."
                />
              </div>
            ) : (
              <ErrorState
                title="Documents unavailable"
                message={list.error ?? 'The document list could not be loaded.'}
                onRetry={list.refresh}
              />
            )
          ) : data === null ? (
            <SkeletonTable rows={6} columns={5} />
          ) : data.items.length === 0 ? (
            <div className="rounded-xl border border-border bg-surface">
              <EmptyState
                icon={<BookOpen aria-hidden className="h-6 w-6" />}
                title={isFiltered ? 'No documents match' : 'No documents yet'}
                message={
                  isFiltered
                    ? 'Try a different search or clear the filters.'
                    : 'Upload a policy, FAQ or guide and its text becomes available to the AI assistant once extraction completes.'
                }
                action={
                  isFiltered ? (
                    <Button variant="outline" size="sm" onClick={resetFilters}>
                      Clear filters
                    </Button>
                  ) : canManage ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setUploadOpen(true);
                      }}
                      leftIcon={<Upload aria-hidden className="h-3.5 w-3.5" />}
                    >
                      Upload your first document
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <PageTransition
              key={`${workspaceId}:${debouncedSearch}:${status}:${extractionStatus}:${page}`}
              className="space-y-3"
            >
              <DocumentTable
                documents={data.items}
                canManage={canManage}
                canIndex={canIndex}
                busyId={busyId}
                onDetails={setDetailDocument}
                onDownload={(document) => {
                  void downloadDocument(document);
                }}
                onReprocess={(document) => {
                  void reprocessDocument(document);
                }}
                onIndex={(document) => {
                  void indexDocument(document);
                }}
                onDelete={setDeleting}
              />
              <Pagination
                page={data.page}
                pageSize={data.limit}
                total={data.total}
                onPageChange={setPage}
                disabled={list.status === 'refreshing'}
                itemLabel="documents"
              />
            </PageTransition>
          )}
        </>
      )}

      {workspaceId !== null ? (
        <>
          <DocumentUploadDialog
            open={uploadOpen}
            workspaceId={workspaceId}
            onClose={() => {
              setUploadOpen(false);
            }}
            onUploaded={(document: DocumentDto) => {
              setUploadOpen(false);
              toast({
                title: 'Document uploaded',
                description: `${document.originalFilename} is queued for text extraction.`,
                tone: 'success',
              });
              setPage(1);
              reload();
            }}
          />

          <DocumentDetailDialog
            open={detailDocument !== null}
            workspaceId={workspaceId}
            document={detailDocument}
            canManage={canManage}
            canIndex={canIndex}
            busy={detailDocument !== null && busyId === detailDocument.id}
            refreshToken={refreshToken}
            onClose={() => {
              setDetailDocument(null);
            }}
            onDownload={(document) => {
              void downloadDocument(document);
            }}
            onReprocess={(document) => {
              void reprocessDocument(document);
            }}
            onIndex={(document) => {
              void indexDocument(document);
            }}
            onDelete={setDeleting}
          />

          <ConfirmDialog
            open={deleting !== null}
            title="Delete this document?"
            confirmLabel="Delete document"
            isConfirming={isDeleting}
            onConfirm={() => {
              void deleteDocument();
            }}
            onCancel={() => {
              setDeleting(null);
            }}
          >
            <p className="text-sm leading-6 text-foreground">
              <span className="font-medium">{deleting?.originalFilename}</span> will be permanently
              removed with its extracted text, and it will stop being available to the AI assistant.
              This cannot be undone.
            </p>
          </ConfirmDialog>
        </>
      ) : null}
    </PageTransition>
  );
}
