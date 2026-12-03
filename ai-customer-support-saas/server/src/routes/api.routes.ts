import { Router } from 'express';

import { env } from '../config/env.config.js';
import { agentRouter } from '../modules/agent/agent.routes.js';
import { analyticsRouter } from '../modules/analytics/analytics.routes.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import {
  conversationRouter,
  ticketConversationRouter,
} from '../modules/conversations/conversation.routes.js';
import { customerPortalRouter } from '../modules/customer-portal/customer-portal.routes.js';
import { customerRouter } from '../modules/customers/customer.routes.js';
import { documentRouter } from '../modules/documents/document.routes.js';
import { escalationRouter } from '../modules/escalations/escalation.routes.js';
import { publicKnowledgeBaseRouter } from '../modules/knowledge-base/kb-public.routes.js';
import { knowledgeBaseRouter } from '../modules/knowledge-base/kb.routes.js';
import { notificationRouter } from '../modules/notifications/notification.routes.js';
import { ragRouter } from '../modules/rag/rag.routes.js';
import { searchRouter } from '../modules/search/search.routes.js';
import { ticketRouter } from '../modules/tickets/ticket.routes.js';
import { workspaceRouter } from '../modules/workspaces/workspace.routes.js';

/**
 * Versioned API root. Feature-module routers are mounted here as they are
 * implemented (auth, workspaces, and future modules).
 *
 * Keeping one assembly point prevents route sprawl and gives every endpoint a
 * consistent `/api/v1/...` prefix.
 */
export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/workspaces', workspaceRouter);
apiRouter.use('/workspaces/:workspaceId/customers', customerRouter);
apiRouter.use('/workspaces/:workspaceId/tickets', ticketRouter);
// Conversation routes nest under the SAME tenant context: the ticket-scoped
// get-or-create/list endpoints under `/tickets/:ticketId/conversations`, and
// top-level `/conversations` for message threading (mergeParams carries the
// parent's `:workspaceId` into every request).
apiRouter.use('/workspaces/:workspaceId/tickets', ticketConversationRouter);
apiRouter.use('/workspaces/:workspaceId/conversations', conversationRouter);
// Knowledge Base routes nest under the SAME tenant context (mergeParams
// carries the workspace param): `/knowledge-base/categories` and
// `/knowledge-base/articles(…/revisions)` for staff, and a DETACHED public
// read router under `/public/knowledge-base/:workspaceSlug` (anonymous,
// published-only — see kb-public.routes.ts for the safety composition).
apiRouter.use('/workspaces/:workspaceId/knowledge-base', knowledgeBaseRouter);
// Document/file routes nest under the SAME workspace tenant context: the
// router itself owns the `/files…` subpaths (uploads, downloads and
// processing-state reads). No public file surface exists — file bytes are
// only behind authenticated routes.
apiRouter.use('/workspaces/:workspaceId', documentRouter);
// RAG management routes (Prompt 13) nest under the SAME tenant context:
// `/rag/status`, `/rag/chunks` and the per-source index/purge endpoints.
// Retrieval itself stays an internal service until an authorized API pattern
// (Prompt 14's answer surface) consumes it.
apiRouter.use('/workspaces/:workspaceId/rag', ragRouter);
// AI support agent (Prompt 14) under the SAME tenant context:
// `/agent/ask` — staff-only grounded question answering. Retrieval stays the
// Prompt 13 internal service; there is deliberately NO customer-facing agent
// route until customer-portal authentication exists (documented limitation).
apiRouter.use('/workspaces/:workspaceId/agent', agentRouter);
// Escalation routes (Prompt 15) nest under the SAME tenant context:
// `/escalations` queue/listing and `/escalations/:escalationId` lifecycle
// mutations. Manual staff escalation and AI-triggered handoffs share the one
// service; customer-facing creation stays deferred behind real customer
// authentication (documented limitation, Prompt 14 pattern).
apiRouter.use('/workspaces/:workspaceId/escalations', escalationRouter);
// Notifications (Prompt 16) under the SAME tenant context:
// `/notifications` (inbox feed), `/notifications/unread-count`, `/:id/read`,
// `/read-all` and `/preferences`. SELF-scoped: the recipient is always
// `req.auth.userId`, never a path/body value — so no cross-user surface exists.
apiRouter.use('/workspaces/:workspaceId/notifications', notificationRouter);
// Unified workspace search (Prompt 17) under the SAME tenant context:
// `/search?q=…&types=…&limit=…` returns a bounded, permission-filtered
// preview across tickets, customers, KB articles, escalations, conversations
// and the CALLER'S OWN notifications. Per-entity RBAC is applied in the
// service; message search stays conversation-scoped at
// `/conversations/:id/messages?search=` where the visibility law can be
// enforced inside the query.
apiRouter.use('/workspaces/:workspaceId/search', searchRouter);
// Analytics & reporting (Prompt 18) under the SAME tenant context:
// `/analytics/overview|tickets|performance|ai` plus the bounded
// `/analytics/reports/tickets.csv` export. All reads are workspace-scoped
// aggregations over existing collections; `analytics.view` (owner/admin) is
// the existing permission gate — no new permission is introduced.
apiRouter.use('/workspaces/:workspaceId/analytics', analyticsRouter);
apiRouter.use('/public/knowledge-base', publicKnowledgeBaseRouter);
// Customer Portal (Prompt 26) — a SEPARATE identity system and surface.
// Tenant selection is the public workspace slug (`/:workspaceSlug`), customer
// access tokens use their own key/audience/type and `requireAuth` never accepts
// them (nor the portal middleware a workspace token). Customer-scoped
// ticket/message routes only ever expose the authenticated customer's own
// live tickets and PUBLIC messages; internal notes are excluded in the query.
apiRouter.use('/customer-portal', customerPortalRouter);
// Customer routes nest under the workspace tenant context:
// `/api/v1/workspaces/:workspaceId/customers` carries the parent's
// `:workspaceId` param (mergeParams) so every customer request is scoped by
// the same validated workspace-context middleware.
apiRouter.get('/', (_req, res) => {
  res.json({
    name: 'AI Customer Support SaaS API',
    version: '1.0.0',
    environment: env.NODE_ENV,
  });
});
