import { describe, expect, it } from 'vitest';
import { normalizeWorkspaceSlug, validateWorkspaceSlug } from './workspace-slug';

describe('workspace slug helpers', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(normalizeWorkspaceSlug('  Acme-Support  ')).toBe('acme-support');
  });

  it('extracts the slug from a pasted portal link', () => {
    expect(normalizeWorkspaceSlug('https://help.example.com/customer/globex-helpdesk/login')).toBe(
      'globex-helpdesk',
    );
    expect(normalizeWorkspaceSlug('example.com/customer/globex-helpdesk?token=1')).toBe(
      'globex-helpdesk',
    );
  });

  it('accepts values the API schema accepts', () => {
    expect(validateWorkspaceSlug('acme-support')).toBeNull();
    expect(validateWorkspaceSlug('team2')).toBeNull();
  });

  it('rejects empty, short, long and malformed values', () => {
    expect(validateWorkspaceSlug('')).toBe('Enter your company workspace.');
    expect(validateWorkspaceSlug('ab')).toMatch(/at least 3 characters/);
    expect(validateWorkspaceSlug('a'.repeat(64))).toMatch(/at most 63 characters/);
    expect(validateWorkspaceSlug('-acme-')).toMatch(/lowercase letters, numbers and single hyphens/);
    expect(validateWorkspaceSlug('acme support')).toMatch(/lowercase letters/);
    expect(validateWorkspaceSlug('acme_support')).toMatch(/lowercase letters/);
  });
});
