/**
 * Client mirrors of the Prompt 11/12 knowledge-base and document contracts
 * (`server/src/modules/documents/document.dto.ts`,
 * `document.validation.ts`, `document.types.ts` and
 * `server/src/modules/knowledge-base/kb.dto.ts`).
 *
 * Every field below exists in an API response; nothing is derived or invented.
 * The document list DTO deliberately omits the extracted text — only the detail
 * read returns it.
 */

// ── Documents ────────────────────────────────────────────────────────────────

/** Storage/processing lifecycle exactly as the backend defines it. */
export const DOCUMENT_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Text-extraction sub-state, independent of the storage lifecycle. */
export const DOCUMENT_EXTRACTION_STATUSES = ['PENDING', 'COMPLETED', 'SKIPPED', 'FAILED'] as const;
export type DocumentExtractionStatus = (typeof DOCUMENT_EXTRACTION_STATUSES)[number];

/** The upload allowlist (server `DOCUMENT_MEDIA_TYPES`), closed registry. */
export const DOCUMENT_MEDIA_TYPES = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;
export type DocumentMediaType = (typeof DOCUMENT_MEDIA_TYPES)[number];

/** Safe, user-displayable extraction failure — never a stack trace. */
export interface DocumentExtractionError {
  readonly code: string;
  readonly message: string;
}

export interface DocumentSummaryDto {
  readonly id: string;
  readonly workspaceId: string;
  /** Optional Knowledge Base article attach-point; null = standalone file. */
  readonly articleId: string | null;
  readonly originalFilename: string;
  readonly mediaType: DocumentMediaType;
  readonly sizeBytes: number;
  readonly checksumSha256: string;
  readonly status: DocumentStatus;
  readonly extractionStatus: DocumentExtractionStatus;
  readonly extractionError: DocumentExtractionError | null;
  readonly uploadedById: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Detail adds the bounded derived text (never the raw bytes). */
export interface DocumentDto extends DocumentSummaryDto {
  readonly extractedText: string | null;
  readonly extractedTextTruncated: boolean;
}

export interface DocumentDetailPayload {
  readonly document: DocumentDto;
}

export interface DocumentListPayload {
  readonly items: readonly DocumentSummaryDto[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface DocumentDeletedPayload {
  readonly id: string;
}

/** Server defaults: page size 20, max 50, search ≤ 100 characters. */
export const DOCUMENT_PAGE_SIZE = 20;
export const DOCUMENT_MAX_PAGE_SIZE = 50;
export const DOCUMENT_SEARCH_MAX_LENGTH = 100;

/**
 * Client-side mirror of the server's default upload cap
 * (`FILE_UPLOAD_MAX_BYTES`, 10 MiB). The server remains authoritative: it
 * answers 413 for anything larger, and that response is surfaced verbatim.
 */
export const DOCUMENT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/** Extensions accepted by the server allowlist (all six map 1:1 to a media type). */
export const DOCUMENT_UPLOAD_EXTENSIONS = ['txt', 'md', 'csv', 'json', 'pdf', 'docx'] as const;
export const DOCUMENT_UPLOAD_ACCEPT = '.txt,.md,.csv,.json,.pdf,.docx';

export interface DocumentListQuery {
  readonly page?: number;
  readonly limit?: number;
  readonly status?: DocumentStatus;
  readonly extractionStatus?: DocumentExtractionStatus;
  readonly articleId?: string;
  /** Case-insensitive filename search, executed on the server. */
  readonly search?: string;
}

export interface UploadDocumentInput {
  readonly file: File;
  /** Optional KB attach-point; the server verifies it belongs to the workspace. */
  readonly articleId?: string;
}

// ── Knowledge Base articles (read-only use here) ─────────────────────────────

export const KB_ARTICLE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type KbArticleStatus = (typeof KB_ARTICLE_STATUSES)[number];

/**
 * The management article DTO. Prompt 24's knowledge-base surface manages
 * document SOURCES, so only the detail read is used here — to resolve the
 * title of an attached article.
 */
export interface KbArticleDto {
  readonly id: string;
  readonly workspaceId: string;
  readonly categoryId: string | null;
  readonly title: string;
  readonly slug: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly status: KbArticleStatus;
  readonly currentRevisionNumber: number;
  readonly publishedAt: string | null;
  readonly archivedAt: string | null;
  readonly createdById: string;
  readonly lastEditedById: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly body: string;
}

export interface KbArticleDetailPayload {
  readonly article: KbArticleDto;
}
