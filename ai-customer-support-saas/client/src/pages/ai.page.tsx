import { useEffect, useState, type JSX } from 'react';
import { Building2, Lock, RefreshCw, Sparkles } from 'lucide-react';
import { PageHeader } from '@/components/common/page-header';
import { PageTransition } from '@/components/common/page-transition';
import { EmptyState } from '@/components/feedback/states';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { roleCan } from '@/features/access/workspace-permissions';
import { AiActivityPanel } from '@/features/ai/components/ai-activity-panel';
import { AiConfigurationPanel } from '@/features/ai/components/ai-configuration-panel';
import { AiStatusPanel } from '@/features/ai/components/ai-status-panel';
import { AgentPlayground } from '@/features/ai/components/agent-playground';
import { ChunkInventory } from '@/features/ai/components/chunk-inventory';
import { useAiActivity } from '@/features/ai/use-ai-activity';
import { useRagStatus } from '@/features/ai/use-rag-status';
import { useActiveWorkspace } from '@/features/workspace/use-workspace';

/**
 * AI management (Prompt 24).
 *
 * What this page can show is bounded by the backend: there is no AI
 * configuration model, no prompt-editing endpoint and no usage-reporting route
 * beyond the analytics overview. The page therefore composes only real reads:
 *
 *   GET  …/rag/status    representation facts + workspace index counts (rag.view)
 *   GET  …/rag/chunks    paged passage inventory + purge (rag.view / rag.index)
 *   POST …/agent/ask     grounded test answers (agent.ask)
 *   GET  …/analytics/overview?range=30d   AI outcome counts (analytics.view)
 *
 * Roles: owners/admins see everything, agents see the playground (with an
 * explanation that indexing details require administration), viewers see an
 * access explanation. Gated reads are never fired for a role that lacks the
 * permission, and every request is re-authorized by the server.
 */
export function AiPage(): JSX.Element {
  const { workspace, role } = useActiveWorkspace();
  const workspaceId = workspace?.id ?? null;

  const canViewIndex = roleCan(role, 'rag.view');
  const canViewActivity = roleCan(role, 'analytics.view');
  const canAsk = roleCan(role, 'agent.ask');
  const hasAccess = canViewIndex || canViewActivity || canAsk;

  const [refreshToken, setRefreshToken] = useState(0);
  const status = useRagStatus({ workspaceId, enabled: canViewIndex, refreshToken });
  const activity = useAiActivity({ workspaceId, enabled: canViewActivity, refreshToken });

  useEffect(() => {
    setRefreshToken(0);
  }, [workspaceId]);

  function reload(): void {
    setRefreshToken((token) => token + 1);
  }

  return (
    <PageTransition className="space-y-4">
      <PageHeader
        breadcrumbs={[{ label: 'Workspace' }, { label: 'AI assistant' }]}
        title="AI assistant"
        description="Inspect how the support assistant is grounded, review what it can retrieve from this workspace, and test answers against its knowledge."
        actions={
          hasAccess ? (
            <Button
              variant="outline"
              size="sm"
              onClick={reload}
              disabled={status.status === 'loading'}
              leftIcon={<RefreshCw aria-hidden className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
          ) : undefined
        }
      />

      {workspace === null ? (
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={<Building2 aria-hidden className="h-6 w-6" />}
            title="No workspace selected"
            message="Choose a workspace to see its AI configuration."
          />
        </div>
      ) : !hasAccess ? (
        <div className="rounded-xl border border-border bg-surface">
          <EmptyState
            icon={<Lock aria-hidden className="h-6 w-6 text-warning" />}
            title="AI management access required"
            message="Viewers cannot read AI indexing data, AI usage or run test questions in this workspace. Ask a workspace administrator for access."
          />
        </div>
      ) : (
        <>
          {canViewActivity ? (
            <AiActivityPanel
              state={activity}
              escalations={activity.metrics?.aiEscalations ?? null}
            />
          ) : null}

          {canViewIndex ? (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <AiStatusPanel state={status} />
                <AiConfigurationPanel status={status.data} />
              </div>
              <ChunkInventory
                workspaceId={workspace.id}
                canIndex={roleCan(role, 'rag.index')}
                refreshToken={refreshToken}
                onIndexChanged={reload}
              />
            </>
          ) : (
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Indexing &amp; configuration</CardTitle>
                  <CardDescription>Administrator-level visibility.</CardDescription>
                </div>
              </CardHeader>
              <CardBody>
                <Alert tone="info" title="Workspace administration access required">
                  Retrieval status, AI configuration facts and the indexed-passage inventory require
                  the workspace AI administration permissions (owner or admin). Your role can still
                  test the assistant below; test answers use the same workspace knowledge.
                </Alert>
              </CardBody>
            </Card>
          )}

          <AgentPlayground workspaceId={workspace.id} canAsk={canAsk} />

          {!canAsk ? (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <Sparkles aria-hidden className="h-3.5 w-3.5" />
              AI test questions are limited to staff roles. The assistant's answers to customers are
              produced by the same grounded pipeline.
            </p>
          ) : null}
        </>
      )}
    </PageTransition>
  );
}
