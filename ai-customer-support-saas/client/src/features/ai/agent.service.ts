import { httpClient } from '@/services/http-client.service';
import type { AgentAnswer } from './types';

/**
 * Grounded AI agent (backend: `server/src/modules/agent`).
 *
 * The playground sends the question WITHOUT a `conversationId`. That is
 * deliberate: a conversation-scoped ask can evaluate escalation rules and
 * update handoff state, while a knowledge-only ask has no conversation to act
 * on and writes no message. Test questions therefore never touch a ticket or a
 * customer thread.
 *
 * The answer is GROUNDED: the server may abstain, and citations are validated
 * against the passages it actually retrieved.
 */
function askPath(workspaceId: string): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agent/ask`;
}

export const agentService = {
  /** POST …/agent/ask — requires `agent.ask` (owner/admin/agent). */
  ask(workspaceId: string, question: string): Promise<AgentAnswer> {
    return httpClient.post<AgentAnswer>(askPath(workspaceId), { question });
  },
};
