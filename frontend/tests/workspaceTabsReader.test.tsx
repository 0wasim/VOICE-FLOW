import { describe, expect, it } from 'vitest';
import { buildWorkspaceTabs, WorkspaceTab } from '../src/features/workspace/model/tabs';

describe('workspace tabs reader contract', () => {
  it('includes the Reader tab for standard users', () => {
    const tabs = buildWorkspaceTabs(false);
    expect(tabs.some((item) => item.id === WorkspaceTab.READER && item.label === 'Reader')).toBe(true);
  });

  it('includes the Lab tab immediately after Studio', () => {
    const tabs = buildWorkspaceTabs(false);
    const studioIndex = tabs.findIndex((item) => item.id === WorkspaceTab.STUDIO);
    const labIndex = tabs.findIndex((item) => item.id === WorkspaceTab.LAB);

    expect(labIndex).toBeGreaterThanOrEqual(0);
    expect(labIndex).toBe(studioIndex + 1);
    expect(tabs[labIndex]?.label).toBe('Lab');
  });
});
