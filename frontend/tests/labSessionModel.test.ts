import { describe, expect, it } from 'vitest';

import type { LabAsset } from '../types';
import {
  buildClipForAsset,
  createDefaultStageTransform,
  createInitialLabState,
  getClipDurationMs,
  labReducer,
} from '../src/features/lab/model/session';

const createAudioAsset = (overrides?: Partial<LabAsset>): LabAsset => ({
  id: 'asset_voice_1',
  kind: 'audio',
  name: 'voice_take.wav',
  mimeType: 'audio/wav',
  sizeBytes: 4096,
  durationMs: 10_000,
  channelCount: 2,
  sampleRate: 44_100,
  createdAt: 1,
  ...overrides,
});

describe('lab session reducer', () => {
  it('imports an asset with a timeline clip and updates selection', () => {
    const initial = createInitialLabState();
    const asset = createAudioAsset();
    const clip = buildClipForAsset(initial.session, asset);

    const next = labReducer(initial, { type: 'add-asset', asset, clip });

    expect(next.session.assets).toHaveLength(1);
    expect(next.session.clips).toHaveLength(1);
    expect(next.selectedAssetId).toBe(asset.id);
    expect(next.selectedClipId).toBe(clip.id);
  });

  it('supports duplicate, split, delete, undo, and redo flows', () => {
    const initial = createInitialLabState();
    const asset = createAudioAsset();
    const baseClip = buildClipForAsset(initial.session, asset);
    const imported = labReducer(initial, { type: 'add-asset', asset, clip: baseClip });
    const selected = labReducer(imported, { type: 'set-selected-clip', clipId: baseClip.id });
    const duplicated = labReducer(selected, { type: 'duplicate-selected-clip' });

    expect(duplicated.session.clips).toHaveLength(2);

    const clipForSplit = duplicated.session.clips[0];
    expect(clipForSplit).toBeDefined();

    const withPlayhead = labReducer(duplicated, {
      type: 'set-playhead',
      playheadMs: Math.round((clipForSplit?.startMs || 0) + (getClipDurationMs(clipForSplit!) / 2)),
    });
    const selectedForSplit = labReducer(withPlayhead, {
      type: 'set-selected-clip',
      clipId: clipForSplit?.id || '',
    });
    const split = labReducer(selectedForSplit, { type: 'split-selected-clip' });

    expect(split.session.clips).toHaveLength(3);

    const deleted = labReducer(split, { type: 'delete-selected-clip' });
    expect(deleted.session.clips).toHaveLength(2);

    const undone = labReducer(deleted, { type: 'undo' });
    expect(undone.session.clips).toHaveLength(3);

    const redone = labReducer(undone, { type: 'redo' });
    expect(redone.session.clips).toHaveLength(2);
  });

  it('stores and clears job state for cancellation-safe UI updates', () => {
    const initial = createInitialLabState();
    const withJob = labReducer(initial, {
      type: 'set-job',
      job: {
        id: 'stem_job',
        kind: 'stem',
        status: 'running',
        progressPct: 48,
        message: 'Running local separation...',
        startedAt: Date.now(),
      },
    });

    expect(withJob.job?.status).toBe('running');

    const cleared = labReducer(withJob, { type: 'set-job', job: null });
    expect(cleared.job).toBeNull();
  });

  it('keeps visual layer transforms editable in the reducer', () => {
    const initial = createInitialLabState();
    const asset: LabAsset = {
      id: 'asset_text_1',
      kind: 'text',
      name: 'title overlay',
      mimeType: 'application/x.voiceflow.text',
      sizeBytes: 64,
      durationMs: 6_000,
      textStyle: {
        preset: 'title',
        text: 'Headline',
        fontFamily: 'Georgia',
        fontSize: 72,
        fontWeight: 700,
        lineHeight: 1.05,
        letterSpacing: 0.5,
        textAlign: 'center',
        color: '#ffffff',
      },
      stageTransform: createDefaultStageTransform({ kind: 'text' }),
      createdAt: 1,
    };
    const clip = buildClipForAsset(initial.session, asset);
    const imported = labReducer(initial, { type: 'add-asset', asset, clip });
    const selected = labReducer(imported, { type: 'set-selected-clip', clipId: clip.id });
    const updated = labReducer(selected, {
      type: 'patch-selected-clip',
      patch: {
        stageTransform: {
          ...clip.stageTransform,
          xPercent: 62,
          yPercent: 28,
          rotationDeg: 12,
          opacity: 0.84,
        },
      },
    });

    expect(updated.session.clips[0]?.stageTransform.xPercent).toBe(62);
    expect(updated.session.clips[0]?.stageTransform.yPercent).toBe(28);
    expect(updated.session.clips[0]?.stageTransform.rotationDeg).toBe(12);
    expect(updated.session.clips[0]?.stageTransform.opacity).toBe(0.84);
  });
});
