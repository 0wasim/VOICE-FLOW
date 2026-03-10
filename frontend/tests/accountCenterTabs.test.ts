import { describe, expect, it } from 'vitest';
import {
  normalizeAccountTab,
  resolveAccountTabFromSearch,
  shouldKeepConversationSelection,
  shouldLazyLoadAccountTab,
} from '../components/account/accountCenterTabs';

describe('accountCenterTabs', () => {
  it('normalizes aliases into supported account tabs', () => {
    expect(normalizeAccountTab('overview')).toBe('account');
    expect(normalizeAccountTab('plan')).toBe('billing');
    expect(normalizeAccountTab('history')).toBe('activity');
    expect(normalizeAccountTab('unknown')).toBe('account');
  });

  it('reads the active account tab from profile deep-link search params', () => {
    expect(resolveAccountTabFromSearch('?vf-screen=profile&vf-tab=support')).toBe('support');
    expect(resolveAccountTabFromSearch('?vf-screen=profile&vf-tab=usage')).toBe('usage');
    expect(resolveAccountTabFromSearch('?vf-screen=profile&vf-tab=weird')).toBe('account');
  });

  it('marks support and activity as lazy tabs', () => {
    expect(shouldLazyLoadAccountTab('support')).toBe(true);
    expect(shouldLazyLoadAccountTab('activity')).toBe(true);
    expect(shouldLazyLoadAccountTab('billing')).toBe(false);
    expect(shouldKeepConversationSelection('support')).toBe(true);
    expect(shouldKeepConversationSelection('activity')).toBe(false);
  });
});
