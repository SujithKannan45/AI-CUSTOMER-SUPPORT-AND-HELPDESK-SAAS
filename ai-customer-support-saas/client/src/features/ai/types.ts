/**
 * Client mirrors of the AI contracts the management surface consumes:
 * the RAG management endpoints (Prompt 13, `server/src/modules/rag/rag.dto.ts`)
 * and the grounded agent endpoint (Prompt 14, `agent.types.ts`).
 *
 * The RAG DTOs deliberately omit chunk text and embedding vectors — they are
 * internal pipeline content and never reach the browser.
 */

// ── RAG / indexing ───────────────────────────────────────────────────────────

export const RAG_CHUNK_SOURCE_TYPES = ['KB_ARTICLE', 'DOCUMENT'] as const;
export type RagChunkSourceType = (typeof RAG_CHUNK_SOURCE_TYPES)[number];

export const RAG_EMBEDDING_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;
export type RagEmbeddingStatus = (typeof RAG_EMBEDDING_STATUSES)[number];

export type RagVectorStore = 'atlas' | 'inmemory';

export interface RagChunkCounts {
  readonly total: number;
  readonly byEmbeddingStatus: Readonly<Record<RagEmbeddingStatus, number>>;
  readonly bySourceType: Readonly<Record<RagChunkSourceType, number>>;
  readonly eligible: number;
}

export interface RagSourceIneligibility {
  readonly draftArticles: number;
  readonly documentsPendingExtraction: number;
  readonly documentsFailedExtraction: number;
}

/** GET …/rag/status — deployment facts and workspace-indexed counts. */
export interface RagStatus {
  readonly embeddingProvider: string | null;
  readonly embeddingModel: string | null;
  readonly embeddingDimensions: number | null;
  readonly vectorStore: RagVectorStore | null;
  readonly chunkCounts: RagChunkCounts;
  readonly sourcesIneligible: RagSourceIneligibility;
}

export interface RagEmbeddingError {
  readonly code: string;
  readonly message: string;
}

export interface RagChunkDto {
  readonly id: string;
  readonly sourceType: RagChunkSourceType;
  readonly sourceId: string;
  readonly chunkIndex: number;
  readonly textLength: number;
  readonly textHash: string;
  readonly sourceHash: string;
  readonly embeddingStatus: RagEmbeddingStatus;
  readonly embeddingModel: string | null;
  readonly embeddingDimensions: number | null;
  readonly embeddingError: RagEmbeddingError | null;
  readonly sourceEligible: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RagChunkListPayload {
  readonly items: readonly RagChunkDto[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface RagChunkListQuery {
  readonly page?: number;
  readonly limit?: number;
  readonly sourceType?: RagChunkSourceType;
  readonly sourceId?: string;
  readonly embeddingStatus?: RagEmbeddingStatus;
}

export const RAG_CHUNK_PAGE_SIZE = 20;
export const RAG_CHUNK_MAX_PAGE_SIZE = 50;

/** Stable skip reasons the indexing run reports (safe to render). */
export const RAG_SKIP_REASON_LABELS = {
  EMPTY_CONTENT: 'The source has no extractable content.',
  SOURCE_TOO_LARGE: 'The source exceeds the indexing size limit.',
  ARTICLE_NOT_PUBLISHED: 'Only published articles can be indexed.',
  EXTRACTED_TEXT_UNAVAILABLE: 'Text extraction has not completed for this document.',
} as const;
export type RagSkipReason = keyof typeof RAG_SKIP_REASON_LABELS;

export type RagIndexOutcome = 'INDEXED' | 'UNCHANGED' | 'SKIPPED';

export interface RagIndexPayload {
  readonly sourceType: RagChunkSourceType;
  readonly sourceId: string;
  readonly outcome: RagIndexOutcome;
  readonly skipReason?: RagSkipReason;
  readonly chunksIndexed: number;
  readonly chunksReused: number;
  readonly chunksRemoved: number;
  readonly embeddingFailures: number;
}

export interface RagPurgePayload {
  readonly sourceType: RagChunkSourceType;
  readonly sourceId: string;
  readonly chunksRemoved: number;
}

// ── Grounded agent (Prompt 14) ───────────────────────────────────────────────

export const AGENT_ABSTENTION_REASONS = [
  'NO_KNOWLEDGE',
  'LOW_RELEVANCE',
  'INSUFFICIENT_EVIDENCE',
  'MODEL_DECLINED',
  'UNCITED_ANSWER',
] as const;
export type AgentAbstentionReason = (typeof AGENT_ABSTENTION_REASONS)[number];

export interface AgentCitation {
  readonly sourceType: RagChunkSourceType;
  readonly sourceId: string;
  /** Article title or document filename; null when the source vanished. */
  readonly title: string | null;
  readonly chunkId: string;
}

/** Provider-reported usage — never estimated client-side. */
export interface AgentTokenUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

export interface AgentAnswered {
  readonly status: 'ANSWERED';
  readonly answer: string;
  readonly citations: readonly AgentCitation[];
  readonly topScore: number;
  readonly passagesRetrieved: number;
  readonly model: string;
  readonly tokenUsage: AgentTokenUsage | null;
}

export interface AgentAbstained {
  readonly status: 'ABSTAINED';
  readonly abstentionReason: AgentAbstentionReason;
  readonly topScore: number | null;
  readonly passagesRetrieved: number;
  readonly model: string | null;
  readonly tokenUsage: AgentTokenUsage | null;
}

export type AgentAnswer = AgentAnswered | AgentAbstained;

/** Server-side bound on the question body (`agentQuestionBodySchema`). */
export const AGENT_QUESTION_MAX_CHARS = 2_000;
