import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '../../core/errors/app-error.js';
import { CustomerModel } from '../customers/customer.model.js';
import type { CustomerDocument } from '../customers/customer.types.js';
import { findWorkspaceBySlug } from '../workspaces/workspace.repository.js';
import type { WorkspaceDocument } from '../workspaces/workspace.types.js';

import { customerPortalParamSchema } from './customer-auth.validation.js';
import { verifyCustomerAccessToken } from './customer.tokens.js';

/**
 * Customer-portal request context.
 *
 * Two composed gates, never one:
 *
 * 1. `requirePortalWorkspace()` resolves `:workspaceSlug` to an ACTIVE
 *    workspace. The slug is the only tenant selector a customer can influence,
 *    it is validated by shape first, and unknown/archived workspaces are a
 *    uniform 404 (no existence oracle). The resulting workspace — not any
 *    client value — is what every downstream query is scoped by.
 *
 * 2. `requireCustomerAuth()` verifies a CUSTOMER access token (separate key,
 *    audience and `type: 'customer_access'`) and loads the customer from the
 *    database. The customer's stored `workspaceId` must equal the workspace
 *    resolved from the slug, otherwise the request is a 404 — a token from
 *    workspace A can never read or write through workspace B's portal, no
 *    matter what is put in the URL. Blocked/archived customers are rejected.
 *
 * Workspace (staff) tokens therefore fail BOTH checks: wrong key/type here,
 * and `requireAuth` rejects customer tokens on staff routes.
 */
export interface CustomerPortalWorkspaceContext {
  readonly workspace: WorkspaceDocument;
}

export interface CustomerPortalAuthContext {
  readonly customerId: string;
  readonly customer: CustomerDocument;
  readonly workspace: WorkspaceDocument;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Present only after `requirePortalWorkspace` succeeded. */
    portal?: CustomerPortalWorkspaceContext;
    /** Present only after `requireCustomerAuth` succeeded. */
    customerAuth?: CustomerPortalAuthContext;
  }
}

interface RequestWithValidated extends Request {
  validated?: { params?: unknown };
}

export function requirePortalWorkspace(): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const validatedParams = (req as RequestWithValidated).validated?.params as
      | Record<string, string>
      | undefined;
    const rawParams = validatedParams ?? (req.params as { workspaceSlug?: string });

    const parsed = customerPortalParamSchema.safeParse({
      workspaceSlug: rawParams['workspaceSlug'],
    });
    if (!parsed.success) {
      next(AppError.notFound('Workspace not found'));
      return;
    }

    const workspace = await findWorkspaceBySlug(parsed.data['workspaceSlug']);
    if (workspace === null || workspace.status !== 'active') {
      next(AppError.notFound('Workspace not found'));
      return;
    }

    req.portal = { workspace };
    next();
  };
}

export function requireCustomerAuth(): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const portal = req.portal;
    if (portal === undefined) {
      // Composition error: the workspace gate must run first.
      next(AppError.unauthorized());
      return;
    }

    const header = req.headers.authorization;
    if (header === undefined || !header.startsWith('Bearer ')) {
      next(AppError.unauthorized());
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    if (token.length === 0) {
      next(AppError.unauthorized());
      return;
    }

    let payload;
    try {
      payload = await verifyCustomerAccessToken(token);
    } catch {
      next(AppError.unauthorized());
      return;
    }

    const customer = await CustomerModel.findById(payload.sub);
    if (
      customer === null ||
      customer.status !== 'active' ||
      !customer.emailVerified ||
      !customer.workspaceId.equals(portal.workspace._id) ||
      // Credential generation: a password reset bumps `credentialVersion`, so
      // every access token issued before it is rejected immediately.
      customer.credentialVersion !== payload.cv
    ) {
      // Foreign-tenant tokens, unverified/blocked customers and stale credential
      // generations share one opaque response: the portal URL proves nothing
      // about the token's tenant.
      next(AppError.unauthorized());
      return;
    }

    req.customerAuth = {
      customerId: customer._id.toHexString(),
      customer,
      workspace: portal.workspace,
    };
    next();
  };
}
