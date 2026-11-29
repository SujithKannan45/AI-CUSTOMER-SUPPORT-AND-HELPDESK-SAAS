import type { JSX } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { RagStatus } from '../types';

/**
 * AI configuration — read-only by backend design.
 *
 * The backend exposes NO workspace-level AI configuration model or endpoints:
 * the agent's system prompt is fixed in `agent.prompts.ts`, and the evidence
 * policy (minimum passages, score floor, context caps) plus the chat provider
 * are deployment environment values. There is nothing safe to edit, so this
 * panel shows only the representation facts the status endpoint already
 * returns and states the limitation plainly instead of offering controls that
 * would not persist.
 */
export function AiConfigurationPanel({ status }: { readonly status: RagStatus | null }): JSX.Element {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>AI configuration</CardTitle>
          <CardDescription>What this release can and cannot change.</CardDescription>
        </div>
        <Badge tone="neutral" appearance="outline">
          Read-only
        </Badge>
      </CardHeader>
      <CardBody className="space-y-4">
        <Alert tone="info" title="No workspace AI settings endpoint exists">
          Workspace instructions, system prompts, model selection, confidence thresholds and
          escalation rules are server-side deployment settings in this release. They are not exposed
          by the API, so they cannot be displayed or edited here — nothing on this page is saved.
        </Alert>

        {status === null ? (
          <p className="text-sm text-muted">
            Deployment facts appear here once the indexing status is available.
          </p>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Embedding provider</dt>
              <dd className="text-sm text-foreground">{status.embeddingProvider ?? 'Not configured'}</dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Embedding model</dt>
              <dd className="text-sm text-foreground">{status.embeddingModel ?? 'Not configured'}</dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Vector dimensions</dt>
              <dd className="text-sm text-foreground">
                {status.embeddingDimensions !== null ? status.embeddingDimensions : 'Unavailable'}
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Vector store</dt>
              <dd className="text-sm text-foreground">
                {status.vectorStore === 'atlas'
                  ? 'Atlas Vector Search'
                  : status.vectorStore === 'inmemory'
                    ? 'In-memory (development)'
                    : 'Unavailable'}
              </dd>
            </div>
          </dl>
        )}

        <p className="text-xs leading-5 text-muted">
          The assistant's hidden instructions and provider credentials are never returned by the API
          and are not shown anywhere in this interface.
        </p>
      </CardBody>
    </Card>
  );
}
