/**
 * Customer workspace-slug helpers for the public entry page (Prompt 31).
 *
 * The portal is slug-addressed: a customer must know their company's workspace
 * before a login or registration screen can exist. These helpers only prepare
 * and shape-check the input — whether a workspace is real is answered by the
 * existing public portal-identity endpoint (`GET /customer-portal/:slug`), the
 * same one the portal screens already use.
 *
 * The rules mirror `server/src/modules/customer-portal/customer-auth.validation.ts`
 * (`workspaceSlugSchema`), so a value that passes here is a value the API can
 * accept. Keep the two in step.
 */

export const WORKSPACE_SLUG_MIN = 3;
export const WORKSPACE_SLUG_MAX = 63;

/** Lowercase letters, digits and single hyphens — no leading/trailing hyphen. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const PORTAL_MARKER = '/customer/';

/**
 * Reduces what a person may type to the bare slug:
 * - surrounds are trimmed and the value is lowercased (slugs are lowercase);
 * - a pasted portal link such as `https://help.example.com/customer/acme/login`
 *   keeps only the segment after `/customer/`, so "open your company link"
 *   works the same as typing the name.
 */
export function normalizeWorkspaceSlug(raw: string): string {
  const trimmed = raw.trim();
  const index = trimmed.toLowerCase().indexOf(PORTAL_MARKER);
  const candidate =
    index >= 0 ? trimmed.slice(index + PORTAL_MARKER.length).split(/[/?#]/)[0] ?? '' : trimmed;
  return candidate.trim().toLowerCase();
}

/**
 * Human message for an unusable value, or null when it is usable.
 * Format only: no workspace is looked up here.
 */
export function validateWorkspaceSlug(raw: string): string | null {
  const value = normalizeWorkspaceSlug(raw);

  if (value.length === 0) return 'Enter your company workspace.';
  if (value.length < WORKSPACE_SLUG_MIN) {
    return `A workspace name has at least ${String(WORKSPACE_SLUG_MIN)} characters.`;
  }
  if (value.length > WORKSPACE_SLUG_MAX) {
    return `A workspace name has at most ${String(WORKSPACE_SLUG_MAX)} characters.`;
  }
  if (!SLUG_PATTERN.test(value)) {
    return 'Use lowercase letters, numbers and single hyphens — for example acme-support.';
  }
  return null;
}
