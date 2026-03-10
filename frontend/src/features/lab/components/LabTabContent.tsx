import React, {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Camera,
  Cpu,
  Download,
  Film,
  Image as ImageIcon,
  Layers3,
  Mic,
  MonitorUp,
  Music2,
  Pause,
  Play,
  Scissors,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  Video,
  Waves,
} from 'lucide-react';

import type {
  LabAsset,
  LabCapabilityProfile,
  LabClip,
  LabExportFormat,
  LabExportJobState,
  LabJob,
  LabRailPanelId,
  LabRecordSource,
  LabRuntimeDefaults,
  LabRuntimeState,
  LabSeparationJobState,
  LabSession,
  LabStageTransform,
  LabTextPreset,
} from '../../../../types';
import { Button } from '../../../../components/Button';
import { SectionCard } from '../../../../components/SectionCard';
import { UploadDropzone } from '../../../../components/ui/UploadDropzone';
import { createTtsJob } from '../../../shared/api/gatewayClient';
import { reportFrontendSignal } from '../../../shared/telemetry/frontendErrors';
import { useWorkspaceViewport } from '../../../shared/ui/useWorkspaceViewport';
import { getLabCapabilityProfile } from '../model/capabilities';
import { LAB_CANVAS_PRESETS } from '../model/canvasPresets';
import { LAB_ELEMENT_PRESETS, LAB_TEXT_PRESETS } from '../model/visualPresets';
import { resolveLabExportExecutionMode, resolveLabRuntimeState } from '../model/orchestration';
import {
  buildClipForAsset,
  createDefaultStageTransform,
  createInitialLabState,
  getClipDurationMs,
  getSessionDurationMs,
  labReducer,
} from '../model/session';
import { decodeAudioBlobToPcmData, decodeAudioFileToPcmData, readVideoMetadata } from '../services/audioData';
import { runEncodeWavTask, runMixRenderTask, runWaveformTask, terminateMediaWorker } from '../services/mediaWorkerClient';
import {
  persistLabAssetBlob,
  persistLabCapabilities,
  persistLabPreferences,
  persistLabRuntimeDefaults,
  persistLabSessionSnapshot,
  readLabRuntimeDefaults,
  readLabAssetBlob,
  readLabPreferences,
  readLabSessionSnapshot,
  removeLabAssetBlob,
} from '../services/storage';
import {
  cancelLabExportJob,
  createLabExportJob,
  createLabSeparationJob,
  fetchLabExportArtifact,
  fetchLabExportJob,
  fetchLabRuntimeDefaults,
  fetchLabSeparationArtifact,
  fetchLabSeparationJob,
} from '../services/orchestration';
import { exportLabCompositionLocally } from '../services/exportTools';
import { runStemSeparationTask, terminateSeparationWorker } from '../services/separationWorkerClient';
import { extractAudioFromVideoFile } from '../services/videoTools';
import type { LabPcmData } from '../workers/contracts';
import { createSynthesisTraceId, inferLanguageFromText, normalizeSynthesisRequest } from '../../../../services/synthesisContractService';
import { pollTtsGatewayJobForAudio } from '../../../../services/ttsGatewayJobService';

interface LabTabContentProps {
  resolvedTheme: 'light' | 'dark';
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

interface LabRuntimeMetrics {
  hydrationMs?: number;
  waveformRenderMs?: number;
  previewRenderMs?: number;
}

interface ActiveStageEntry {
  asset: LabAsset;
  clip: LabClip;
  localTimeMs: number;
}

interface RecordCaptureState {
  source: LabRecordSource;
  startedAt: number;
  mimeType: string;
}

const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.m4a,.aac,.flac,.ogg';
const VIDEO_ACCEPT = 'video/*,.mp4,.webm,.mov,.m4v';
const IMAGE_ACCEPT = 'image/*,.png,.jpg,.jpeg,.webp';
const PREVIEW_SAMPLE_RATE = 44100;
const LAB_BACKGROUND_SWATCHES = ['#0f172a', '#020617', '#111827', '#1d4ed8', '#0f766e', '#f97316', '#be123c', '#f8fafc'];
const LAB_TTS_VOICE_OPTIONS = ['Fenrir', 'Puck', 'Kore', 'Charon', 'Aoede', 'Leda'];
const LAB_PANELS: Array<{ id: LabRailPanelId; label: string; detail: string }> = [
  { id: 'media', label: 'Media', detail: 'Uploads and project library' },
  { id: 'canvas', label: 'Canvas', detail: 'All display presets and background' },
  { id: 'text', label: 'Text', detail: 'Overlay planning and copy' },
  { id: 'audio', label: 'Audio', detail: 'Voice, music, and separation tools' },
  { id: 'videos', label: 'Videos', detail: 'Video imports and extraction' },
  { id: 'images', label: 'Images', detail: 'Image slots and poster workflow' },
  { id: 'elements', label: 'Elements', detail: 'Branded scene accents' },
  { id: 'record', label: 'Record', detail: 'Audio, camera, and screen capture' },
  { id: 'tts', label: 'TTS', detail: 'Narration generation' },
];

const makeId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const formatMs = (value: number): string => {
  const totalSeconds = Math.max(0, Math.round(value / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const isVisualAssetKind = (kind: LabAsset['kind']): boolean => (
  kind === 'video' || kind === 'image' || kind === 'text' || kind === 'element' || kind === 'recording'
);

const getClipLocalTimeMs = (clip: LabClip, playheadMs: number): number => {
  const elapsedMs = Math.max(0, playheadMs - clip.startMs);
  const playbackMultiplier = Math.max(0.25, clip.playbackRate || 1);
  return clamp(
    clip.trimStartMs + Math.round(elapsedMs * playbackMultiplier),
    clip.trimStartMs,
    clip.trimEndMs
  );
};

const buildStageStyle = (transform: LabStageTransform): React.CSSProperties => ({
  position: 'absolute',
  left: `${clamp(transform.xPercent, 0, 100)}%`,
  top: `${clamp(transform.yPercent, 0, 100)}%`,
  width: `${clamp(transform.widthPercent, 4, 100)}%`,
  height: `${clamp(transform.heightPercent, 4, 100)}%`,
  opacity: clamp(transform.opacity, 0, 1),
  zIndex: Math.round(transform.zIndex || 0),
  transform: `translate(-50%, -50%) scale(${clamp(transform.scale, 0.2, 3)}) rotate(${transform.rotationDeg || 0}deg)`,
  transformOrigin: 'center center',
});

const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
};

const decodeBase64ToArrayBuffer = (value: string): ArrayBuffer => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
};

const buildAudioAsset = (
  file: File,
  pcmData: LabPcmData,
  waveform?: LabAsset['waveform'],
  sourceAssetId?: string
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'audio',
  name: file.name,
  mimeType: file.type || 'audio/wav',
  sizeBytes: file.size,
  durationMs: pcmData.durationMs,
  channelCount: pcmData.channels.length,
  sampleRate: pcmData.sampleRate,
  createdAt: Date.now(),
  ...(waveform ? { waveform } : {}),
  ...(sourceAssetId ? { sourceAssetId } : {}),
});

const buildVideoAsset = (
  file: File,
  durationMs: number
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'video',
  name: file.name,
  mimeType: file.type || 'video/mp4',
  sizeBytes: file.size,
  durationMs,
  createdAt: Date.now(),
  stageTransform: createDefaultStageTransform({ kind: 'video' }),
});

const buildImageAsset = (
  file: File,
  dimensions: { width: number; height: number }
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'image',
  name: file.name,
  mimeType: file.type || 'image/png',
  sizeBytes: file.size,
  durationMs: 8_000,
  intrinsicWidth: dimensions.width,
  intrinsicHeight: dimensions.height,
  createdAt: Date.now(),
  stageTransform: createDefaultStageTransform({ kind: 'image' }),
});

const buildTextAsset = (
  preset: LabTextPreset,
  text: string
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'text',
  name: `${preset.replace(/_/g, ' ')} text`,
  mimeType: 'application/x.voiceflow.text',
  sizeBytes: text.length,
  durationMs: 6_000,
  textStyle: {
    ...LAB_TEXT_PRESETS[preset],
    text,
  },
  createdAt: Date.now(),
  stageTransform: createDefaultStageTransform({ kind: 'text' }),
});

const buildElementAsset = (
  preset: keyof typeof LAB_ELEMENT_PRESETS
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'element',
  name: preset.replace(/_/g, ' '),
  mimeType: 'application/x.voiceflow.element',
  sizeBytes: 1,
  durationMs: 8_000,
  elementStyle: {
    ...LAB_ELEMENT_PRESETS[preset],
  },
  createdAt: Date.now(),
  stageTransform: createDefaultStageTransform({ kind: 'element' }),
});

const buildRecordingAsset = (
  file: File,
  durationMs: number,
  source: LabRecordSource
): LabAsset => ({
  id: makeId('lab_asset'),
  kind: 'recording',
  name: file.name,
  mimeType: file.type || 'video/webm',
  sizeBytes: file.size,
  durationMs,
  recordSource: source,
  createdAt: Date.now(),
  stageTransform: createDefaultStageTransform({ kind: 'recording' }),
});

const toAudioFilename = (input: string, suffix: string): string => {
  const base = input.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'lab_mix';
  return `${base}_${suffix}.wav`;
};

const toVisualFilename = (suffix: string, extension: string): string => {
  const safeSuffix = suffix.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'lab';
  return `voiceflow_${safeSuffix}.${extension}`;
};

const chooseRecordMimeType = (source: LabRecordSource): string => {
  const candidates = source === 'audio'
    ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
    : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  for (const candidate of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return source === 'audio' ? 'audio/webm' : 'video/webm';
};

const clipFingerprint = (session: LabSession): string => JSON.stringify({
  clips: session.clips.map((clip) => ({
    id: clip.id,
    assetId: clip.assetId,
    startMs: clip.startMs,
    trimStartMs: clip.trimStartMs,
    trimEndMs: clip.trimEndMs,
    gain: clip.gain,
    muted: clip.muted,
    solo: clip.solo,
    playbackRate: clip.playbackRate,
    pitchSemitones: clip.pitchSemitones,
    fadeInMs: clip.fadeInMs,
    fadeOutMs: clip.fadeOutMs,
    normalize: clip.normalize,
    denoiseAmount: clip.denoiseAmount,
    eqPreset: clip.eqPreset,
    enabled: clip.enabled,
    visible: clip.visible,
    stageTransform: clip.stageTransform,
  })),
  assets: session.assets.map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    durationMs: asset.durationMs,
    waveform: asset.waveform?.coarse.length || 0,
    text: asset.textStyle?.text || '',
    elementShape: asset.elementStyle?.shape || '',
  })),
});

const renderPreviewMixForClips = async (
  clips: LabClip[],
  pcmDataByAssetId: Map<string, LabPcmData>,
  onProgress: (payload: { progressPct: number; message: string; runtime?: string }) => void,
  signal?: AbortSignal
): Promise<Blob | null> => {
  const audioClips = clips.filter((clip) => pcmDataByAssetId.has(clip.assetId));
  if (!audioClips.length) {
    return null;
  }
  const audioByAssetId = Object.fromEntries(
    Array.from(pcmDataByAssetId.entries()).map(([assetId, audio]) => [assetId, audio])
  );
  const renderResponse = await runMixRenderTask(audioClips, audioByAssetId, {
    outputSampleRate: PREVIEW_SAMPLE_RATE,
    normalizeMaster: true,
    ...(signal ? { signal } : {}),
    onProgress,
  });
  const wav = await runEncodeWavTask(renderResponse.audio);
  return wav.blob;
};

const readImageDimensions = async (file: File): Promise<{ width: number; height: number }> => {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({
        width: Math.max(1, image.naturalWidth || 1),
        height: Math.max(1, image.naturalHeight || 1),
      });
      image.onerror = () => reject(new Error('Unable to read image dimensions in this browser.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
};

const LabTabContent: React.FC<LabTabContentProps> = ({ resolvedTheme, onToast }) => {
  const { mode, isPhone } = useWorkspaceViewport();
  const [state, dispatch] = useReducer(labReducer, undefined, createInitialLabState);
  const deferredSession = useDeferredValue(state.session);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const audioImportInputRef = useRef<HTMLInputElement | null>(null);
  const videoImportInputRef = useRef<HTMLInputElement | null>(null);
  const imageImportInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string>('');
  const sessionRef = useRef<LabSession>(state.session);
  const playheadRef = useRef<number>(state.session.transport.playheadMs);
  const pcmDataByAssetIdRef = useRef<Map<string, LabPcmData>>(new Map());
  const urlRegistryRef = useRef<Set<string>>(new Set());
  const previewJobAbortRef = useRef<AbortController | null>(null);
  const actionJobAbortRef = useRef<AbortController | null>(null);
  const exportJobAbortRef = useRef<AbortController | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const clipButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const stageVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const manualTransportOriginRef = useRef<{ startedAt: number; playheadMs: number } | null>(null);
  const recordingControllerRef = useRef<{
    recorder: MediaRecorder | null;
    streams: MediaStream[];
    chunks: BlobPart[];
    source: LabRecordSource | null;
    mimeType: string;
  }>({
    recorder: null,
    streams: [],
    chunks: [],
    source: null,
    mimeType: '',
  });
  const lastLayoutTelemetryRef = useRef<string>('');
  const lastTimelineTelemetryRef = useRef<string>('');
  const [isHydrating, setIsHydrating] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [runtimeMetrics, setRuntimeMetrics] = useState<LabRuntimeMetrics>({});
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<LabRailPanelId>('media');
  const [runtimeDefaults, setRuntimeDefaults] = useState<LabRuntimeDefaults>(() => readLabRuntimeDefaults());
  const [backendSeparationJob, setBackendSeparationJob] = useState<LabSeparationJobState | null>(null);
  const [backendExportJob, setBackendExportJob] = useState<LabExportJobState | null>(null);
  const [ttsText, setTtsText] = useState('Create a clean narration clip for this timeline.');
  const [ttsVoiceId, setTtsVoiceId] = useState(LAB_TTS_VOICE_OPTIONS[0]!);
  const [textPreset, setTextPreset] = useState<LabTextPreset>('title');
  const [textDraft, setTextDraft] = useState('Big headline');
  const [recordHint, setRecordHint] = useState('Recording tools are browser-first so the 2 vCPU backend stays free for queue work.');
  const [recordingState, setRecordingState] = useState<RecordCaptureState | null>(null);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [isTransportPlaying, setIsTransportPlaying] = useState(false);

  const isDarkUi = resolvedTheme === 'dark';
  const capabilityProfile = useMemo<LabCapabilityProfile>(() => getLabCapabilityProfile({ runtimeMetrics }), [runtimeMetrics]);
  const activeCapabilities = state.capabilities ?? capabilityProfile;
  const selectedAsset = useMemo(
    () => state.session.assets.find((asset) => asset.id === state.selectedAssetId) || null,
    [state.selectedAssetId, state.session.assets]
  );
  const selectedClip = useMemo(
    () => state.session.clips.find((clip) => clip.id === state.selectedClipId) || null,
    [state.selectedClipId, state.session.clips]
  );
  const selectedClipAsset = useMemo(
    () => state.session.assets.find((asset) => asset.id === (selectedClip?.assetId || '')) || selectedAsset || null,
    [selectedAsset, selectedClip, state.session.assets]
  );
  const audioAssets = useMemo(
    () => state.session.assets.filter((asset) => asset.kind === 'audio'),
    [state.session.assets]
  );
  const videoAssets = useMemo(
    () => state.session.assets.filter((asset) => asset.kind === 'video' || asset.kind === 'recording'),
    [state.session.assets]
  );
  const imageAssets = useMemo(
    () => state.session.assets.filter((asset) => asset.kind === 'image'),
    [state.session.assets]
  );
  const textAssets = useMemo(
    () => state.session.assets.filter((asset) => asset.kind === 'text'),
    [state.session.assets]
  );
  const elementAssets = useMemo(
    () => state.session.assets.filter((asset) => asset.kind === 'element'),
    [state.session.assets]
  );
  const timelineDurationMs = useMemo(
    () => Math.max(getSessionDurationMs(state.session), selectedAsset?.durationMs || 0, 30_000),
    [selectedAsset?.durationMs, state.session]
  );
  const timelineWidth = Math.max(
    isPhone ? 640 : mode === 'desktop' ? 920 : 780,
    Math.round((timelineDurationMs / 1000) * (isPhone ? 52 : mode === 'desktop' ? 82 : 66) * state.session.transport.zoomLevel)
  );
  const deferredFingerprint = useDeferredValue(clipFingerprint(state.session));
  const persistableSession = useMemo(
    () => ({
      version: state.session.version,
      canvas: state.session.canvas,
      assets: state.session.assets,
      tracks: state.session.tracks,
      clips: state.session.clips,
      transport: {
        playheadMs: 0,
        zoomLevel: state.session.transport.zoomLevel,
        isPlaying: false,
      },
    }),
    [state.session.assets, state.session.canvas, state.session.clips, state.session.tracks, state.session.transport.zoomLevel, state.session.version]
  );
  const previewRenderableClips = deferredSession.clips;
  const visualClipCount = useMemo(
    () => state.session.clips.filter((clip) => {
      if (!clip.enabled || !clip.visible) return false;
      const asset = state.session.assets.find((item) => item.id === clip.assetId);
      return Boolean(asset && isVisualAssetKind(asset.kind));
    }).length,
    [state.session.assets, state.session.clips]
  );
  const runtimeState = useMemo<LabRuntimeState>(
    () => resolveLabRuntimeState({
      capabilities: activeCapabilities,
      defaults: runtimeDefaults,
      timelineDurationMs,
      backendQueueActive: (
        backendSeparationJob?.status === 'queued'
        || backendSeparationJob?.status === 'running'
        || backendExportJob?.status === 'queued'
        || backendExportJob?.status === 'running'
      ),
    }),
    [activeCapabilities, backendExportJob?.status, backendSeparationJob?.status, runtimeDefaults, timelineDurationMs]
  );
  const exportExecutionMode = useMemo(
    () => resolveLabExportExecutionMode({
      capabilities: activeCapabilities,
      defaults: runtimeDefaults,
      runtimeState,
      timelineDurationMs,
      visualClipCount,
    }),
    [activeCapabilities, runtimeDefaults, runtimeState, timelineDurationMs, visualClipCount]
  );
  const activeStageEntries = useMemo<ActiveStageEntry[]>(
    () => state.session.clips
      .map((clip) => {
        if (!clip.enabled || !clip.visible) return null;
        const asset = state.session.assets.find((item) => item.id === clip.assetId);
        if (!asset || !isVisualAssetKind(asset.kind)) return null;
        const clipEndMs = clip.startMs + getClipDurationMs(clip);
        if (state.session.transport.playheadMs < clip.startMs || state.session.transport.playheadMs > clipEndMs) {
          return null;
        }
        return {
          asset,
          clip,
          localTimeMs: getClipLocalTimeMs(clip, state.session.transport.playheadMs),
        };
      })
      .filter((entry): entry is ActiveStageEntry => Boolean(entry))
      .sort((left, right) => left.clip.stageTransform.zIndex - right.clip.stageTransform.zIndex),
    [state.session.assets, state.session.clips, state.session.transport.playheadMs]
  );
  const autoPreviewAllowed = runtimeState.autoPreviewAllowed;
  const shellCardPadding = isPhone ? 'p-3' : 'p-4';

  useEffect(() => {
    sessionRef.current = state.session;
    playheadRef.current = state.session.transport.playheadMs;
  }, [state.session]);

  useEffect(() => {
    let cancelled = false;
    const restoreDefaults = async () => {
      try {
        const remoteDefaults = await fetchLabRuntimeDefaults();
        if (cancelled) return;
        setRuntimeDefaults(remoteDefaults);
        persistLabRuntimeDefaults(remoteDefaults);
      } catch {
        if (cancelled) return;
        setRuntimeDefaults(readLabRuntimeDefaults());
      }
    };
    void restoreDefaults();
    return () => {
      cancelled = true;
    };
  }, []);

  const recordRuntimeMetric = useCallback((key: keyof LabRuntimeMetrics, value: number) => {
    if (!Number.isFinite(value) || value <= 0) return;
    setRuntimeMetrics((current) => {
      const previous = Number(current[key] || 0);
      if (previous >= value) return current;
      return { ...current, [key]: Math.round(value) };
    });
  }, []);

  const storeObjectUrl = useCallback((url: string): string => {
    urlRegistryRef.current.add(url);
    return url;
  }, []);

  const setJob = useCallback((job: LabJob | null) => {
    dispatch({ type: 'set-job', job });
  }, []);

  const runActionJob = useCallback(async <T,>(
    nextJob: Omit<LabJob, 'status' | 'progressPct' | 'startedAt'>,
    runner: (controller: AbortController) => Promise<T>
  ): Promise<T> => {
    actionJobAbortRef.current?.abort();
    const controller = new AbortController();
    actionJobAbortRef.current = controller;
    setJob({
      ...nextJob,
      status: 'running',
      progressPct: 5,
      startedAt: Date.now(),
    });
    try {
      const result = await runner(controller);
      if (!controller.signal.aborted) {
        setJob({
          ...nextJob,
          status: 'done',
          progressPct: 100,
          startedAt: Date.now(),
          message: nextJob.message,
        });
      }
      return result;
    } catch (error) {
      const isAbort = error instanceof DOMException && error.name === 'AbortError';
      setJob({
        ...nextJob,
        status: isAbort ? 'cancelled' : 'error',
        progressPct: 0,
        startedAt: Date.now(),
        message: isAbort ? 'Lab action cancelled.' : nextJob.message,
        ...(isAbort ? {} : { error: error instanceof Error ? error.message : String(error) }),
      });
      throw error;
    } finally {
      if (actionJobAbortRef.current === controller) {
        actionJobAbortRef.current = null;
      }
    }
  }, [setJob]);

  const runExportJob = useCallback(async <T,>(
    nextJob: Omit<LabJob, 'status' | 'progressPct' | 'startedAt'>,
    runner: (controller: AbortController) => Promise<T>
  ): Promise<T> => {
    exportJobAbortRef.current?.abort();
    const controller = new AbortController();
    exportJobAbortRef.current = controller;
    setJob({
      ...nextJob,
      status: 'running',
      progressPct: 5,
      startedAt: Date.now(),
    });
    try {
      const result = await runner(controller);
      if (!controller.signal.aborted) {
        setJob({
          ...nextJob,
          status: 'done',
          progressPct: 100,
          startedAt: Date.now(),
          message: nextJob.message,
        });
      }
      return result;
    } catch (error) {
      const isAbort = error instanceof DOMException && error.name === 'AbortError';
      setJob({
        ...nextJob,
        status: isAbort ? 'cancelled' : 'error',
        progressPct: 0,
        startedAt: Date.now(),
        message: isAbort ? 'Lab export cancelled.' : nextJob.message,
        ...(isAbort ? {} : { error: error instanceof Error ? error.message : String(error) }),
      });
      throw error;
    } finally {
      if (exportJobAbortRef.current === controller) {
        exportJobAbortRef.current = null;
      }
    }
  }, [setJob]);

  useEffect(() => {
    previewJobAbortRef.current?.abort();
    if (state.job?.status === 'running' && state.job.kind !== 'export') {
      actionJobAbortRef.current?.abort();
    }
  }, [activePanel, state.job?.kind, state.job?.status, state.selectedAssetId, state.selectedClipId, state.session.canvas.presetId, state.session.transport.zoomLevel]);

  useEffect(() => {
    dispatch({ type: 'set-capabilities', capabilities: capabilityProfile });
    persistLabCapabilities(capabilityProfile);
  }, [capabilityProfile]);

  useEffect(() => {
    const signature = `${mode}|${activeCapabilities.tier}|${activeCapabilities.runtimeGuardrails.degraded}`;
    if (lastLayoutTelemetryRef.current === signature) return;
    lastLayoutTelemetryRef.current = signature;
    void reportFrontendSignal({
      message: 'lab.layout_mode',
      component: 'LabTabContent',
      metadata: {
        layoutMode: mode,
        tier: activeCapabilities.tier,
        degraded: activeCapabilities.runtimeGuardrails.degraded,
      },
    });
  }, [activeCapabilities.runtimeGuardrails.degraded, activeCapabilities.tier, mode]);

  useEffect(() => {
    const registeredUrls = urlRegistryRef.current;

    const restore = async () => {
      const hydrationStartedAt = performance.now();
      setIsHydrating(true);
      try {
        const preferences = readLabPreferences();
        if (preferences?.selectedTool) {
          dispatch({ type: 'set-active-tool', tool: preferences.selectedTool });
        }
        if (preferences?.selectedPanel) {
          setActivePanel(preferences.selectedPanel);
        }

        const snapshot = readLabSessionSnapshot();
        if (!snapshot) {
          setIsHydrating(false);
          return;
        }

        const restoredAssets: LabAsset[] = [];
        for (const asset of snapshot.session.assets) {
          const nextAsset: LabAsset = { ...asset };
          const blob = await readLabAssetBlob(asset.id);
          if (blob) {
            const objectUrl = URL.createObjectURL(blob);
            registeredUrls.add(objectUrl);
            nextAsset.objectUrl = objectUrl;
          }
          if (asset.kind === 'audio' && blob) {
            const pcm = await decodeAudioBlobToPcmData(blob);
            pcmDataByAssetIdRef.current.set(asset.id, pcm);
            if (!asset.waveform) {
              const waveform = await runWaveformTask(pcm);
              nextAsset.waveform = {
                coarse: waveform.coarse,
                detail: waveform.detail,
                durationMs: waveform.durationMs,
                sampleRate: waveform.sampleRate,
                channels: waveform.channels,
              };
            }
          } else if ((asset.kind === 'video' || asset.kind === 'recording') && blob) {
            const file = new File([blob], asset.name, { type: asset.mimeType });
            const metadata = await readVideoMetadata(file).catch(() => ({ durationMs: asset.durationMs, posterBlob: null }));
            if (metadata.posterBlob) {
              const posterUrl = URL.createObjectURL(metadata.posterBlob);
              registeredUrls.add(posterUrl);
              nextAsset.posterUrl = posterUrl;
            }
          } else if (asset.kind === 'image' && blob && (!asset.intrinsicWidth || !asset.intrinsicHeight)) {
            const dimensions = await readImageDimensions(new File([blob], asset.name, { type: asset.mimeType })).catch(() => null);
            if (dimensions) {
              nextAsset.intrinsicWidth = dimensions.width;
              nextAsset.intrinsicHeight = dimensions.height;
            }
          }
          if (!blob && (asset.kind === 'audio' || asset.kind === 'video' || asset.kind === 'recording' || asset.kind === 'image')) {
            continue;
          }
          restoredAssets.push(nextAsset);
        }

        const restoredSession: LabSession = {
          version: snapshot.session.version,
          canvas: snapshot.session.canvas || createInitialLabState().session.canvas,
          assets: restoredAssets,
          tracks: snapshot.session.tracks,
          clips: snapshot.session.clips.filter((clip) => restoredAssets.some((asset) => asset.id === clip.assetId)),
          transport: snapshot.session.transport,
        };

        dispatch({
          type: 'hydrate',
          session: restoredSession,
          ...(snapshot.selectedAssetId ? { selectedAssetId: snapshot.selectedAssetId } : {}),
          ...(snapshot.selectedClipId ? { selectedClipId: snapshot.selectedClipId } : {}),
          ...(snapshot.selectedTool ? { activeTool: snapshot.selectedTool } : {}),
        });
      } finally {
        setIsHydrating(false);
        recordRuntimeMetric('hydrationMs', performance.now() - hydrationStartedAt);
      }
    };

    void restore();

    return () => {
      terminateMediaWorker();
      terminateSeparationWorker();
      previewJobAbortRef.current?.abort();
      actionJobAbortRef.current?.abort();
      exportJobAbortRef.current?.abort();
      recordingControllerRef.current.recorder?.stop();
      recordingControllerRef.current.streams.forEach((stream) => {
        stream.getTracks().forEach((track) => track.stop());
      });
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      Array.from(registeredUrls).forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore cleanup failure
        }
      });
    };
  }, [recordRuntimeMetric]);

  useEffect(() => {
    persistLabPreferences({ selectedTool: state.activeTool, selectedPanel: activePanel });
    persistLabSessionSnapshot(persistableSession, {
      selectedAssetId: state.selectedAssetId,
      selectedClipId: state.selectedClipId,
      selectedTool: state.activeTool,
    });
  }, [activePanel, persistableSession, state.activeTool, state.selectedAssetId, state.selectedClipId]);

  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio) return undefined;

    const onTimeUpdate = () => {
      dispatch({ type: 'set-playhead', playheadMs: Math.round(audio.currentTime * 1000) });
    };
    const onPlay = () => setIsTransportPlaying(true);
    const onPause = () => setIsTransportPlaying(false);
    const onEnded = () => setIsTransportPlaying(false);

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
    };
  }, []);

  useEffect(() => {
    if (!isTransportPlaying || previewUrl) return undefined;
    manualTransportOriginRef.current = {
      startedAt: performance.now(),
      playheadMs: playheadRef.current,
    };
    let frame = 0;
    const tick = () => {
      const origin = manualTransportOriginRef.current;
      if (!origin) return;
      const nextPlayhead = origin.playheadMs + (performance.now() - origin.startedAt);
      if (nextPlayhead >= timelineDurationMs) {
        dispatch({ type: 'set-playhead', playheadMs: timelineDurationMs });
        setIsTransportPlaying(false);
        return;
      }
      dispatch({ type: 'set-playhead', playheadMs: Math.round(nextPlayhead) });
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [isTransportPlaying, previewUrl, timelineDurationMs]);

  useEffect(() => {
    activeStageEntries.forEach((entry) => {
      if (entry.asset.kind !== 'video' && entry.asset.kind !== 'recording') return;
      const element = stageVideoRefs.current[entry.clip.id];
      if (!element) return;
      const nextTime = clamp(
        entry.localTimeMs / 1000,
        0,
        Math.max(0, Number.isFinite(element.duration) ? element.duration : entry.asset.durationMs / 1000)
      );
      if (Math.abs((element.currentTime || 0) - nextTime) > 0.12) {
        element.currentTime = nextTime;
      }
      if (isTransportPlaying) {
        void element.play().catch(() => undefined);
      } else {
        element.pause();
      }
    });
    Object.entries(stageVideoRefs.current).forEach(([clipId, element]) => {
      if (!element) return;
      if (!activeStageEntries.some((entry) => entry.clip.id === clipId) || !isTransportPlaying) {
        element.pause();
      }
    });
  }, [activeStageEntries, isTransportPlaying]);

  useEffect(() => {
    if (!recordingState) {
      setRecordingElapsedMs(0);
      return undefined;
    }
    setRecordingElapsedMs(Date.now() - recordingState.startedAt);
    const timer = window.setInterval(() => {
      setRecordingElapsedMs(Date.now() - recordingState.startedAt);
    }, 250);
    return () => window.clearInterval(timer);
  }, [recordingState]);

  const buildWaveform = useCallback(async (pcmData: LabPcmData): Promise<LabAsset['waveform']> => {
    const startedAt = performance.now();
    const waveform = await runWaveformTask(pcmData);
    recordRuntimeMetric('waveformRenderMs', performance.now() - startedAt);
    return {
      coarse: waveform.coarse,
      detail: activeCapabilities.waveformDetail === 'full' ? waveform.detail : waveform.coarse,
      durationMs: waveform.durationMs,
      sampleRate: waveform.sampleRate,
      channels: waveform.channels,
    };
  }, [activeCapabilities.waveformDetail, recordRuntimeMetric]);

  const addAudioFile = useCallback(async (
    file: File,
    options?: { sourceAssetId?: string; autoSelect?: boolean; recordSource?: LabRecordSource }
  ) => {
    const pcmData = await decodeAudioFileToPcmData(file);
    const waveform = await buildWaveform(pcmData);
    const asset = buildAudioAsset(file, pcmData, waveform, options?.sourceAssetId);
    if (options?.recordSource) {
      asset.recordSource = options.recordSource;
    }
    const clip = buildClipForAsset(sessionRef.current, asset);
    asset.objectUrl = storeObjectUrl(URL.createObjectURL(file));
    pcmDataByAssetIdRef.current.set(asset.id, pcmData);
    await persistLabAssetBlob(asset.id, file);
    startTransition(() => {
      dispatch({ type: 'add-asset', asset, clip });
    });
    if (options?.autoSelect !== false) {
      dispatch({ type: 'set-selected-asset', assetId: asset.id });
      dispatch({ type: 'set-selected-clip', clipId: clip.id });
      dispatch({ type: 'set-playhead', playheadMs: clip.startMs });
    }
    return asset;
  }, [buildWaveform, storeObjectUrl]);

  const addVideoFile = useCallback(async (file: File, kind: 'video' | 'recording' = 'video', recordSource?: LabRecordSource) => {
    const metadata = await readVideoMetadata(file);
    const asset = kind === 'recording'
      ? buildRecordingAsset(file, metadata.durationMs, recordSource || 'camera')
      : buildVideoAsset(file, metadata.durationMs);
    asset.objectUrl = storeObjectUrl(URL.createObjectURL(file));
    if (metadata.posterBlob) {
      asset.posterUrl = storeObjectUrl(URL.createObjectURL(metadata.posterBlob));
    }
    const clip = buildClipForAsset(sessionRef.current, asset);
    await persistLabAssetBlob(asset.id, file);
    startTransition(() => {
      dispatch({ type: 'add-asset', asset, clip });
    });
    dispatch({ type: 'set-selected-asset', assetId: asset.id });
    dispatch({ type: 'set-selected-clip', clipId: clip.id });
    dispatch({ type: 'set-playhead', playheadMs: clip.startMs });
    return asset;
  }, [storeObjectUrl]);

  const addImageFile = useCallback(async (file: File) => {
    const dimensions = await readImageDimensions(file);
    const asset = buildImageAsset(file, dimensions);
    const clip = buildClipForAsset(sessionRef.current, asset);
    asset.objectUrl = storeObjectUrl(URL.createObjectURL(file));
    await persistLabAssetBlob(asset.id, file);
    startTransition(() => {
      dispatch({ type: 'add-asset', asset, clip });
    });
    dispatch({ type: 'set-selected-asset', assetId: asset.id });
    dispatch({ type: 'set-selected-clip', clipId: clip.id });
    dispatch({ type: 'set-playhead', playheadMs: clip.startMs });
    return asset;
  }, [storeObjectUrl]);

  const handleAudioFilesSelected = useCallback(async (files: File[]) => {
    if (!files.length) return;
    try {
      for (const file of files) {
        await addAudioFile(file);
      }
      onToast(`${files.length} audio asset${files.length > 1 ? 's' : ''} added to Lab.`, 'success');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Audio import failed.', 'error');
    }
  }, [addAudioFile, onToast]);

  const handleVideoFilesSelected = useCallback(async (files: File[]) => {
    if (!files.length) return;
    if (!activeCapabilities.videoImportEnabled) {
      onToast('Video import is disabled on this device profile.', 'info');
      return;
    }
    try {
      for (const file of files) {
        await addVideoFile(file);
      }
      onToast(`${files.length} video asset${files.length > 1 ? 's' : ''} added to Lab.`, 'success');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Video import failed.', 'error');
    }
  }, [activeCapabilities.videoImportEnabled, addVideoFile, onToast]);

  const handleImageFilesSelected = useCallback(async (files: File[]) => {
    if (!files.length) return;
    try {
      for (const file of files) {
        await addImageFile(file);
      }
      onToast(`${files.length} image layer${files.length > 1 ? 's' : ''} added to Lab.`, 'success');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Image import failed.', 'error');
    }
  }, [addImageFile, onToast]);

  const handleAudioInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    void handleAudioFilesSelected(files);
  };

  const handleVideoInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    void handleVideoFilesSelected(files);
  };

  const handleImageInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    void handleImageFilesSelected(files);
  };

  const selectedAudioAsset = useMemo(() => {
    if (selectedAsset?.kind === 'audio') return selectedAsset;
    if (selectedClip) {
      const clipAsset = state.session.assets.find((asset) => asset.id === selectedClip.assetId && asset.kind === 'audio');
      if (clipAsset) return clipAsset;
    }
    return null;
  }, [selectedAsset, selectedClip, state.session.assets]);
  const selectedSeparationAsset = useMemo(() => {
    if (selectedAsset && (selectedAsset.kind === 'audio' || selectedAsset.kind === 'video' || selectedAsset.kind === 'recording')) return selectedAsset;
    if (!selectedClip) return null;
    const clipAsset = state.session.assets.find((asset) => asset.id === selectedClip.assetId);
    if (clipAsset && (clipAsset.kind === 'audio' || clipAsset.kind === 'video' || clipAsset.kind === 'recording')) return clipAsset;
    return null;
  }, [selectedAsset, selectedClip, state.session.assets]);

  const runPreviewJob = useCallback(async (clips: LabClip[], autoPreview: boolean): Promise<Blob | null> => {
    previewJobAbortRef.current?.abort();
    const controller = new AbortController();
    previewJobAbortRef.current = controller;
    setJob({
      id: 'lab_preview',
      kind: 'mix',
      status: 'running',
      progressPct: 4,
      message: autoPreview ? 'Rendering Lab preview mix...' : 'Refreshing Lab preview mix...',
      startedAt: Date.now(),
    });
    const previewStartedAt = performance.now();
    try {
      const blob = await renderPreviewMixForClips(
        clips,
        pcmDataByAssetIdRef.current,
        (payload) => {
          setJob({
            id: 'lab_preview',
            kind: 'mix',
            status: 'running',
            progressPct: payload.progressPct,
            message: payload.message,
            startedAt: Date.now(),
            ...(payload.runtime ? { runtime: payload.runtime } : {}),
          });
        },
        controller.signal
      );
      if (!blob) {
        setJob(null);
        return null;
      }
      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const nextUrl = URL.createObjectURL(blob);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
      const previewRenderMs = performance.now() - previewStartedAt;
      recordRuntimeMetric('previewRenderMs', previewRenderMs);
      void reportFrontendSignal({
        message: 'lab.preview_render_latency',
        component: 'LabTabContent',
        metadata: {
          layoutMode: mode,
          previewRenderMs: Math.round(previewRenderMs),
          autoPreview,
          tier: activeCapabilities.tier,
          clipCount: clips.length,
        },
      });
      setJob({
        id: 'lab_preview',
        kind: 'mix',
        status: 'done',
        progressPct: 100,
        message: autoPreview ? 'Preview mix ready.' : 'Preview refreshed.',
        startedAt: Date.now(),
      });
      return blob;
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setJob({
          id: 'lab_preview',
          kind: 'mix',
          status: 'error',
          progressPct: 0,
          message: 'Preview generation failed.',
          startedAt: Date.now(),
          error: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    } finally {
      if (previewJobAbortRef.current === controller) {
        previewJobAbortRef.current = null;
      }
    }
  }, [activeCapabilities.tier, mode, recordRuntimeMetric, setJob]);

  useEffect(() => {
    if (!selectedClip) {
      if (isPhone) setMobileInspectorOpen(false);
      return;
    }
    if (isPhone) setMobileInspectorOpen(true);
    const clipButton = clipButtonRefs.current[selectedClip.id];
    if (clipButton) {
      clipButton.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }, [isPhone, selectedClip]);

  useEffect(() => {
    const timeline = timelineScrollRef.current;
    if (!timeline) return undefined;

    let timeoutId: number | null = null;
    const onScroll = () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        const signature = `${mode}|${Math.round(timeline.scrollLeft / 24)}`;
        if (lastTimelineTelemetryRef.current === signature) return;
        lastTimelineTelemetryRef.current = signature;
        void reportFrontendSignal({
          message: 'lab.timeline_scroll',
          component: 'LabTabContent',
          metadata: {
            layoutMode: mode,
            scrollLeft: Math.round(timeline.scrollLeft),
          },
        });
      }, 180);
    };

    timeline.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      timeline.removeEventListener('scroll', onScroll);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [mode]);

  useEffect(() => {
    if (isHydrating || !autoPreviewAllowed) return undefined;
    if (!previewRenderableClips.some((clip) => pcmDataByAssetIdRef.current.has(clip.assetId))) {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
        setPreviewUrl('');
      }
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void runPreviewJob(previewRenderableClips, true).catch(() => undefined);
    }, 360);

    return () => {
      window.clearTimeout(timer);
    };
  }, [autoPreviewAllowed, deferredFingerprint, isHydrating, previewRenderableClips, runPreviewJob]);

  const handleTogglePlayback = async () => {
    const audio = previewAudioRef.current;
    if (previewUrl && audio) {
      if (audio.paused) {
        audio.currentTime = Math.max(0, state.session.transport.playheadMs / 1000);
        await audio.play().catch(() => undefined);
      } else {
        audio.pause();
      }
      return;
    }
    if (isTransportPlaying) {
      setIsTransportPlaying(false);
      return;
    }
    manualTransportOriginRef.current = {
      startedAt: performance.now(),
      playheadMs: state.session.transport.playheadMs,
    };
    setIsTransportPlaying(true);
  };

  const handleSeek = (playheadMs: number) => {
    dispatch({ type: 'set-playhead', playheadMs });
    const audio = previewAudioRef.current;
    if (audio && previewUrl) {
      audio.currentTime = playheadMs / 1000;
    }
    if (isTransportPlaying && !previewUrl) {
      manualTransportOriginRef.current = { startedAt: performance.now(), playheadMs };
    }
  };

  const handleExtractVideoAudio = async () => {
    if (!selectedAsset || (selectedAsset.kind !== 'video' && selectedAsset.kind !== 'recording')) {
      onToast('Select a video or recording asset first.', 'info');
      return;
    }
    if (!runtimeState.heavyToolsEnabled) {
      onToast('Video extraction is paused on this device profile to keep Lab responsive.', 'info');
      return;
    }
    const blob = await readLabAssetBlob(selectedAsset.id);
    if (!blob) {
      onToast('Video source is no longer cached for extraction.', 'error');
      return;
    }
    try {
      const audioBlob = await runActionJob(
        {
          id: 'lab_video_extract',
          kind: 'video_extract',
          message: 'Extracting audio from imported video...',
        },
        async (controller) => extractAudioFromVideoFile(new File([blob], selectedAsset.name, { type: selectedAsset.mimeType }), {
          signal: controller.signal,
          onProgress: (payload) => {
            setJob({
              id: 'lab_video_extract',
              kind: 'video_extract',
              status: 'running',
              progressPct: payload.progressPct,
              message: payload.message,
              startedAt: Date.now(),
            });
          },
        })
      );
      const extractedFile = new File([audioBlob], toAudioFilename(selectedAsset.name, 'audio'), { type: 'audio/wav' });
      await addAudioFile(extractedFile, { sourceAssetId: selectedAsset.id });
      onToast('Audio extracted from video and added to the Lab timeline.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Video audio extraction failed.', 'error');
    }
  };

  const waitForBackendSeparationJob = useCallback(async (jobId: string, signal: AbortSignal) => {
    while (!signal.aborted) {
      const nextJob = await fetchLabSeparationJob(jobId);
      setBackendSeparationJob(nextJob);
      setJob({
        id: nextJob.id,
        kind: 'hq_stem',
        status: nextJob.status === 'completed' ? 'done' : nextJob.status === 'failed' ? 'error' : 'running',
        progressPct: nextJob.progress,
        message: nextJob.message,
        startedAt: Date.now(),
        ...(nextJob.backendMode ? { runtime: nextJob.backendMode } : {}),
        ...(nextJob.error ? { error: nextJob.error } : {}),
      });
      if (nextJob.status === 'completed' || nextJob.status === 'failed') {
        return nextJob;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
    }
    throw new DOMException('Aborted', 'AbortError');
  }, [setJob]);

  const waitForBackendExportJob = useCallback(async (jobId: string, signal: AbortSignal) => {
    while (!signal.aborted) {
      const nextJob = await fetchLabExportJob(jobId);
      setBackendExportJob(nextJob);
      setJob({
        id: nextJob.id,
        kind: 'export',
        status: nextJob.status === 'completed' ? 'done' : nextJob.status === 'failed' ? 'error' : nextJob.status === 'cancelled' ? 'cancelled' : 'running',
        progressPct: nextJob.progress,
        message: nextJob.message,
        startedAt: Date.now(),
        ...(nextJob.backendMode ? { runtime: nextJob.backendMode } : {}),
        ...(nextJob.error ? { error: nextJob.error } : {}),
      });
      if (nextJob.status === 'completed' || nextJob.status === 'failed' || nextJob.status === 'cancelled') {
        return nextJob;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
    }
    throw new DOMException('Aborted', 'AbortError');
  }, [setJob]);

  const runStemAction = async (downloadMode?: 'voice' | 'background') => {
    if (!selectedAudioAsset || !activeCapabilities.sourceSeparationEnabled) {
      onToast('Source separation is unavailable for this device profile.', 'info');
      return;
    }
    const pcmData = pcmDataByAssetIdRef.current.get(selectedAudioAsset.id);
    if (!pcmData) {
      onToast('The selected audio asset is not decoded yet.', 'info');
      return;
    }
    try {
      const separated = await runActionJob(
        {
          id: 'lab_stem',
          kind: 'stem',
          message: 'Running vocal/background extraction locally...',
        },
        async (controller) => {
          return runStemSeparationTask(pcmData, activeCapabilities, {
            signal: controller.signal,
            onProgress: (payload) => {
              setJob({
                id: 'lab_stem',
                kind: 'stem',
                status: 'running',
                progressPct: payload.progressPct,
                message: payload.message,
                startedAt: Date.now(),
                ...(payload.runtime ? { runtime: payload.runtime } : {}),
              });
            },
          });
        }
      );

      const [voiceWav, backgroundWav] = await Promise.all([
        runEncodeWavTask(separated.voice),
        runEncodeWavTask(separated.background),
      ]);

      if (downloadMode === 'voice') {
        downloadBlob(voiceWav.blob, toAudioFilename(selectedAudioAsset.name, 'voice_only'));
      } else if (downloadMode === 'background') {
        downloadBlob(backgroundWav.blob, toAudioFilename(selectedAudioAsset.name, 'background_only'));
      }

      const voiceFile = new File([voiceWav.blob], toAudioFilename(selectedAudioAsset.name, 'voice_stem'), { type: 'audio/wav' });
      const backgroundFile = new File([backgroundWav.blob], toAudioFilename(selectedAudioAsset.name, 'background_stem'), { type: 'audio/wav' });
      await addAudioFile(voiceFile, { sourceAssetId: selectedAudioAsset.id, autoSelect: false });
      await addAudioFile(backgroundFile, { sourceAssetId: selectedAudioAsset.id, autoSelect: false });
      onToast(`Stem extraction complete via ${separated.runtime}.`, 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Stem extraction failed.', 'error');
    }
  };

  const runBackendStemAction = async (mode: 'insert' | 'download_vocals' | 'download_instrumental' = 'insert') => {
    if (!selectedSeparationAsset) {
      onToast('Select an audio or video asset first.', 'info');
      return;
    }
    const blob = await readLabAssetBlob(selectedSeparationAsset.id);
    if (!blob) {
      onToast('The selected source is no longer cached locally.', 'error');
      return;
    }
    try {
      const completedJob = await runActionJob(
        {
          id: 'lab_hq_stem',
          kind: 'hq_stem',
          message: 'Queueing Demucs HQ separation...',
        },
        async (controller) => {
          const created = await createLabSeparationJob(
            new File([blob], selectedSeparationAsset.name, { type: selectedSeparationAsset.mimeType }),
            { modelName: 'htdemucs_ft' }
          );
          setBackendSeparationJob(created);
          return waitForBackendSeparationJob(created.id, controller.signal);
        }
      );
      if (completedJob.status !== 'completed') {
        throw new Error(completedJob.error || 'Demucs HQ separation failed.');
      }
      const [vocalsBlob, instrumentalBlob] = await Promise.all([
        fetchLabSeparationArtifact(completedJob.id, 'vocals'),
        fetchLabSeparationArtifact(completedJob.id, 'instrumental'),
      ]);
      if (mode === 'download_vocals') {
        downloadBlob(vocalsBlob, toAudioFilename(selectedSeparationAsset.name, 'vocals_hq'));
      } else if (mode === 'download_instrumental') {
        downloadBlob(instrumentalBlob, toAudioFilename(selectedSeparationAsset.name, 'instrumental_hq'));
      } else {
        await addAudioFile(
          new File([vocalsBlob], toAudioFilename(selectedSeparationAsset.name, 'vocals_hq'), { type: 'audio/wav' }),
          { sourceAssetId: selectedSeparationAsset.id, autoSelect: false }
        );
        await addAudioFile(
          new File([instrumentalBlob], toAudioFilename(selectedSeparationAsset.name, 'instrumental_hq'), { type: 'audio/wav' }),
          { sourceAssetId: selectedSeparationAsset.id, autoSelect: false }
        );
      }
      onToast('Demucs HQ separation completed from the backend queue.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Demucs HQ separation failed.', 'error');
    }
  };

  const handleCreateTtsClip = async () => {
    const safeText = ttsText.trim();
    if (!safeText) {
      onToast('Enter narration text before generating TTS.', 'info');
      return;
    }
    try {
      const traceId = createSynthesisTraceId('GEM');
      const requestPayload = normalizeSynthesisRequest({
        engine: 'GEM',
        text: safeText,
        voiceId: ttsVoiceId,
        language: inferLanguageFromText(safeText),
        speed: 1,
        traceId,
      });
      const result = await runActionJob(
        {
          id: 'lab_tts',
          kind: 'tts',
          message: 'Generating TTS narration for Lab...',
        },
        async (controller) => {
          const created = await createTtsJob({
            engine: 'GEM',
            ...requestPayload,
            voiceId: requestPayload.voice_id,
            request_id: traceId,
          });
          if (created.status === 'completed' && created.result?.audioBase64) {
            return {
              audioBytes: decodeBase64ToArrayBuffer(created.result.audioBase64),
              responseHeaders: created.result.headers || {},
            };
          }
          const jobId = String(created.jobId || created.requestId || '').trim();
          if (!jobId) {
            throw new Error('TTS queue did not return a job id.');
          }
          return pollTtsGatewayJobForAudio({
            jobId,
            runtimeLabel: 'Lab TTS',
            engine: 'GEM',
            signal: controller.signal,
          });
        }
      );
      const audioFile = new File([result.audioBytes], toAudioFilename(`tts_${Date.now()}`, 'narration'), { type: 'audio/wav' });
      await addAudioFile(audioFile);
      onToast('TTS narration added to the Lab timeline.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Lab TTS failed.', 'error');
    }
  };

  const resolveExportAudioBlob = useCallback(async (signal: AbortSignal): Promise<Blob | null> => {
    return renderPreviewMixForClips(
      state.session.clips,
      pcmDataByAssetIdRef.current,
      (payload) => {
        setJob({
          id: 'lab_export_audio',
          kind: 'mix',
          status: 'running',
          progressPct: Math.max(8, payload.progressPct),
          message: payload.message,
          startedAt: Date.now(),
          ...(payload.runtime ? { runtime: payload.runtime } : {}),
        });
      },
      signal
    );
  }, [setJob, state.session.clips]);

  const handleExportMix = async () => {
    try {
      const blob = await runActionJob(
        {
          id: 'lab_export_audio',
          kind: 'mix',
          message: 'Rendering final Lab WAV export...',
        },
        async (controller) => resolveExportAudioBlob(controller.signal)
      );
      if (!blob) {
        onToast('Add at least one audio clip before exporting.', 'info');
        return;
      }
      downloadBlob(blob, 'voiceflow_lab_mix.wav');
      onToast('Final Lab mix exported as WAV.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Mix export failed.', 'error');
    }
  };

  const captureLocalVisualExport = useCallback(async (
    controller: AbortController,
    format: LabExportFormat
  ): Promise<Blob> => {
    const audioBlob = await resolveExportAudioBlob(controller.signal).catch(() => null);
    return exportLabCompositionLocally({
      canvas: state.session.canvas,
      assets: state.session.assets,
      clips: state.session.clips.filter((clip) => clip.enabled),
      audioBlob,
      signal: controller.signal,
      onProgress: (payload) => {
        setJob({
          id: format === 'webm' ? 'lab_export_webm' : 'lab_export_capture',
          kind: 'export',
          status: 'running',
          progressPct: Math.max(10, payload.progressPct),
          message: payload.message,
          startedAt: Date.now(),
          runtime: runtimeState.effectiveBrowserMode,
        });
      },
      resolveAssetBlob: readLabAssetBlob,
    });
  }, [resolveExportAudioBlob, runtimeState.effectiveBrowserMode, setJob, state.session.assets, state.session.canvas, state.session.clips]);

  const handleExportWebm = async () => {
    try {
      const blob = await runExportJob(
        {
          id: 'lab_export_webm',
          kind: 'export',
          message: exportExecutionMode === 'backend_queue'
            ? 'Capturing a conservative local WebM before backend finalization...'
            : 'Capturing Lab WebM locally...',
        },
        async (controller) => captureLocalVisualExport(controller, 'webm')
      );
      downloadBlob(blob, toVisualFilename('lab_export', 'webm'));
      onToast('WebM export completed locally.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'WebM export failed.', 'error');
    }
  };

  const handleQueueMp4Export = async () => {
    try {
      const completedJob = await runExportJob(
        {
          id: 'lab_export_mp4',
          kind: 'export',
          message: exportExecutionMode === 'backend_queue'
            ? 'Capturing browser-safe source, then queueing MP4 finalization...'
            : 'Preparing browser-first source for queued MP4 finalization...',
        },
        async (controller) => {
          const captureBlob = await captureLocalVisualExport(controller, 'mp4');
          const captureFile = new File([captureBlob], toVisualFilename('capture', 'webm'), { type: captureBlob.type || 'video/webm' });
          const created = await createLabExportJob(captureFile, {
            format: 'mp4',
            sourceMediaType: captureFile.type,
            browserMode: runtimeState.effectiveBrowserMode,
          });
          setBackendExportJob(created);
          return waitForBackendExportJob(created.id, controller.signal);
        }
      );
      if (completedJob.status !== 'completed') {
        throw new Error(completedJob.error || 'Queued MP4 export failed.');
      }
      const artifact = await fetchLabExportArtifact(completedJob.id);
      downloadBlob(artifact, toVisualFilename('final_export', 'mp4'));
      onToast('Queued MP4 export completed.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Queued MP4 export failed.', 'error');
    }
  };

  const handleRemoveSelectedClip = () => {
    if (!selectedClip) return;
    dispatch({ type: 'delete-selected-clip' });
    onToast('Clip removed from Lab timeline.', 'success');
  };

  const handleRemoveSelectedAsset = async () => {
    if (!selectedAsset) return;
    dispatch({ type: 'remove-asset', assetId: selectedAsset.id });
    pcmDataByAssetIdRef.current.delete(selectedAsset.id);
    await removeLabAssetBlob(selectedAsset.id);
    if (selectedAsset.objectUrl) {
      URL.revokeObjectURL(selectedAsset.objectUrl);
      urlRegistryRef.current.delete(selectedAsset.objectUrl);
    }
    if (selectedAsset.posterUrl) {
      URL.revokeObjectURL(selectedAsset.posterUrl);
      urlRegistryRef.current.delete(selectedAsset.posterUrl);
    }
    onToast('Asset removed from Lab.', 'success');
  };

  const clipSummaryLabel = selectedClip ? `${formatMs(getClipDurationMs(selectedClip))} clip` : 'Select a clip to edit';
  const showAdvancedTools = runtimeState.heavyToolsEnabled;
  const activePanelMeta = LAB_PANELS.find((panel) => panel.id === activePanel) || LAB_PANELS[0]!;

  const handleInsertText = () => {
    const safeText = textDraft.trim();
    if (!safeText) {
      onToast('Enter text before inserting an overlay.', 'info');
      return;
    }
    const asset = buildTextAsset(textPreset, safeText);
    const clip = buildClipForAsset(sessionRef.current, asset);
    startTransition(() => {
      dispatch({ type: 'add-asset', asset, clip });
    });
    dispatch({ type: 'set-selected-asset', assetId: asset.id });
    dispatch({ type: 'set-selected-clip', clipId: clip.id });
    dispatch({ type: 'set-playhead', playheadMs: clip.startMs });
    onToast('Text overlay added to the Lab stage.', 'success');
  };

  const handleUpdateSelectedText = () => {
    if (!selectedAsset || selectedAsset.kind !== 'text' || !selectedClip) {
      onToast('Select a text layer first.', 'info');
      return;
    }
    const safeText = textDraft.trim();
    dispatch({
      type: 'update-asset',
      assetId: selectedAsset.id,
      patch: {
        name: `${textPreset.replace(/_/g, ' ')} overlay`,
        textStyle: {
          ...(selectedAsset.textStyle || LAB_TEXT_PRESETS[textPreset]),
          preset: textPreset,
          text: safeText,
        },
      },
    });
    dispatch({
      type: 'patch-selected-clip',
      patch: { label: safeText.slice(0, 32) || selectedClip.label },
    });
    onToast('Selected text overlay updated.', 'success');
  };

  const handleInsertElement = (preset: keyof typeof LAB_ELEMENT_PRESETS) => {
    const asset = buildElementAsset(preset);
    const clip = buildClipForAsset(sessionRef.current, asset);
    startTransition(() => {
      dispatch({ type: 'add-asset', asset, clip });
    });
    dispatch({ type: 'set-selected-asset', assetId: asset.id });
    dispatch({ type: 'set-selected-clip', clipId: clip.id });
    dispatch({ type: 'set-playhead', playheadMs: clip.startMs });
    onToast(`${preset.replace(/_/g, ' ')} element added to the stage.`, 'success');
  };

  const handleUpdateSelectedClipTransform = (patch: Partial<LabStageTransform>) => {
    if (!selectedClip) return;
    dispatch({
      type: 'patch-selected-clip',
      patch: {
        stageTransform: {
          ...selectedClip.stageTransform,
          ...patch,
        },
      },
    });
  };

  const stopRecording = useCallback(() => {
    const controller = recordingControllerRef.current;
    if (!controller.recorder) return;
    setRecordHint('Finalizing browser recording and inserting it into the timeline.');
    controller.recorder.stop();
  }, []);

  const startRecording = useCallback(async (source: LabRecordSource) => {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices) {
      setRecordHint('This browser cannot expose recording devices here.');
      onToast('Recording APIs are unavailable in this browser.', 'info');
      return;
    }
    if (recordingControllerRef.current.recorder) {
      stopRecording();
      return;
    }
    try {
      const streams: MediaStream[] = [];
      let stream: MediaStream;
      if (source === 'audio') {
        stream = await mediaDevices.getUserMedia({ audio: true });
        streams.push(stream);
      } else if (source === 'camera') {
        stream = await mediaDevices.getUserMedia({ audio: true, video: true });
        streams.push(stream);
      } else if (source === 'screen') {
        stream = await mediaDevices.getDisplayMedia({ video: true, audio: true });
        streams.push(stream);
      } else {
        const screenStream = await mediaDevices.getDisplayMedia({ video: true, audio: true });
        const micStream = await mediaDevices.getUserMedia({ audio: true });
        streams.push(screenStream, micStream);
        stream = new MediaStream([
          ...screenStream.getVideoTracks(),
          ...screenStream.getAudioTracks(),
          ...micStream.getAudioTracks(),
        ]);
      }
      const mimeType = chooseRecordMimeType(source);
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType });
        recordingControllerRef.current.streams.forEach((item) => {
          item.getTracks().forEach((track) => track.stop());
        });
        recordingControllerRef.current = {
          recorder: null,
          streams: [],
          chunks: [],
          source: null,
          mimeType: '',
        };
        setRecordingState(null);
        const file = new File([blob], toVisualFilename(`record_${source}_${Date.now()}`, 'webm'), { type: mimeType });
        void (async () => {
          try {
            if (source === 'audio') {
              await addAudioFile(file, { recordSource: source });
            } else {
              await addVideoFile(file, 'recording', source);
            }
            onToast('Recording inserted into the Lab timeline.', 'success');
          } catch (error) {
            onToast(error instanceof Error ? error.message : 'Recording import failed.', 'error');
          }
        })();
      };
      recordingControllerRef.current = {
        recorder,
        streams: source === 'screen_camera' ? streams : [stream],
        chunks,
        source,
        mimeType,
      };
      recorder.start(250);
      setRecordingState({
        source,
        startedAt: Date.now(),
        mimeType,
      });
      setRecordHint(
        source === 'audio'
          ? 'Recording microphone input locally.'
          : source === 'camera'
            ? 'Recording camera and microphone locally.'
            : source === 'screen'
              ? 'Recording screen capture locally.'
              : 'Recording screen and microphone locally.'
      );
      onToast('Recording started in the browser.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Recording permission was denied.';
      setRecordHint(`Recording check failed: ${message}`);
      onToast(message, 'error');
    }
  }, [addAudioFile, addVideoFile, onToast, stopRecording]);

  const handleCancelActiveWork = async () => {
    previewJobAbortRef.current?.abort();
    actionJobAbortRef.current?.abort();
    exportJobAbortRef.current?.abort();
    if (backendExportJob && ['queued', 'running'].includes(backendExportJob.status)) {
      try {
        const cancelled = await cancelLabExportJob(backendExportJob.id);
        setBackendExportJob(cancelled);
      } catch {
        // ignore cancellation errors
      }
    }
    onToast('Cancelled active Lab work.', 'info');
  };

  const handleRecordProbe = async (kind: 'audio' | 'camera' | 'screen') => {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices) {
      setRecordHint('This browser cannot expose recording devices here.');
      onToast('Recording APIs are unavailable in this browser.', 'info');
      return;
    }
    try {
      const stream = kind === 'screen'
        ? await mediaDevices.getDisplayMedia({ video: true, audio: true })
        : await mediaDevices.getUserMedia(kind === 'audio' ? { audio: true } : { audio: true, video: true });
      stream.getTracks().forEach((track) => track.stop());
      setRecordHint(
        kind === 'audio'
          ? 'Microphone permission looks healthy for browser-first recording.'
          : kind === 'camera'
            ? 'Camera + microphone permission looks healthy for browser-first capture.'
            : 'Screen capture permission looks healthy for browser-first recording.'
      );
      onToast('Recording permissions look healthy on this device.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Recording permission was denied.';
      setRecordHint(`Recording check failed: ${message}`);
      onToast(message, 'error');
    }
  };

  const panelContent = (
    <div className="space-y-3">
      <div className={`rounded-2xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-300' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
        <div className="text-xs font-bold uppercase tracking-[0.14em] text-cyan-500">{activePanelMeta.label}</div>
        <div className={`mt-1 text-sm ${isDarkUi ? 'text-slate-400' : 'text-gray-600'}`}>{activePanelMeta.detail}</div>
      </div>
      {activePanel === 'media' ? (
        <>
          <UploadDropzone
            accept={AUDIO_ACCEPT}
            multiple
            label="Import audio"
            hint="Drop WAV, MP3, M4A, FLAC or OGG"
            onFilesSelected={(files) => { void handleAudioFilesSelected(files); }}
          />
          <UploadDropzone
            accept={VIDEO_ACCEPT}
            multiple
            disabled={!activeCapabilities.videoImportEnabled}
            label="Import video"
            hint={activeCapabilities.videoImportEnabled ? 'Drop MP4, MOV or WebM' : 'Video tools are paused for this device'}
            onFilesSelected={(files) => { void handleVideoFilesSelected(files); }}
          />
          <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
            {state.session.assets.length} project assets are cached in IndexedDB so reloads stay fast without straining the backend.
          </div>
        </>
      ) : null}
      {activePanel === 'canvas' ? (
        <>
          <div className="grid gap-2">
            {LAB_CANVAS_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => dispatch({ type: 'set-canvas-preset', presetId: preset.id })}
                className={`rounded-2xl border px-3 py-2 text-left transition ${
                  state.session.canvas.presetId === preset.id
                    ? isDarkUi
                      ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-50'
                      : 'border-cyan-300 bg-cyan-50 text-cyan-700'
                    : isDarkUi
                      ? 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{preset.label}</span>
                  <span className="text-[11px] opacity-75">{preset.aspectLabel}</span>
                </div>
                <div className="text-[11px] opacity-75">{preset.audienceLabel} | {preset.width}x{preset.height}</div>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {LAB_BACKGROUND_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                aria-label={`Canvas background ${swatch}`}
                onClick={() => dispatch({ type: 'set-canvas-background', background: swatch })}
                className={`h-9 w-9 rounded-full border-2 ${state.session.canvas.background === swatch ? 'border-cyan-400' : 'border-white/20'}`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </>
      ) : null}
      {activePanel === 'text' ? (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className={`text-[11px] font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Preset</span>
              <select
                value={textPreset}
                onChange={(event) => {
                  const nextPreset = event.target.value as LabTextPreset;
                  setTextPreset(nextPreset);
                  setTextDraft(LAB_TEXT_PRESETS[nextPreset].text);
                }}
                className={`h-10 rounded-2xl border px-3 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-gray-200 bg-white text-gray-800'}`}
              >
                {Object.keys(LAB_TEXT_PRESETS).map((preset) => (
                  <option key={preset} value={preset}>{preset.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </label>
            <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
              Desktop-first text overlays stay editable on the stage, while export still routes through the browser-first composition path.
            </div>
          </div>
          <textarea value={textDraft} onChange={(event) => setTextDraft(event.target.value)} rows={5} className={`w-full rounded-2xl border px-3 py-2 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-gray-200 bg-white text-gray-800'}`} />
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="sm" variant="secondary" icon={<Type size={14} />} onClick={handleInsertText}>
              Add text overlay
            </Button>
            <Button size="sm" variant="ghost" icon={<Sparkles size={14} />} onClick={handleUpdateSelectedText} disabled={selectedAsset?.kind !== 'text'}>
              Update selected text
            </Button>
          </div>
        </div>
      ) : null}
      {activePanel === 'audio' ? (
        <div className="grid gap-2">
          <Button size="sm" variant="secondary" icon={<Music2 size={14} />} onClick={() => { void runStemAction(); }} disabled={!selectedAudioAsset || !showAdvancedTools}>
            Quick separate in browser
          </Button>
          <Button size="sm" variant="secondary" icon={<Cpu size={14} />} onClick={() => { void runBackendStemAction('insert'); }} disabled={!selectedSeparationAsset}>
            Queue Demucs HQ
          </Button>
          <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => { void runBackendStemAction('download_vocals'); }} disabled={!selectedSeparationAsset}>
            Download HQ vocals
          </Button>
          <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => { void runBackendStemAction('download_instrumental'); }} disabled={!selectedSeparationAsset}>
            Download HQ instrumental
          </Button>
          <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
            Quick preview uses the browser worker path. Final-quality stems queue onto the backend one at a time so the 2 vCPU pod never stalls.
          </div>
        </div>
      ) : null}
      {activePanel === 'videos' ? (
        <div className="grid gap-2">
          <Button size="sm" variant="secondary" icon={<Video size={14} />} onClick={() => videoImportInputRef.current?.click()} disabled={!activeCapabilities.videoImportEnabled}>
            Import video
          </Button>
          <Button size="sm" variant="ghost" icon={<Film size={14} />} onClick={() => { void handleExtractVideoAudio(); }} disabled={!(selectedAsset?.kind === 'video' || selectedAsset?.kind === 'recording') || !showAdvancedTools}>
            Extract audio from selected video
          </Button>
          <Button size="sm" variant="secondary" icon={<Cpu size={14} />} onClick={() => { void handleQueueMp4Export(); }}>
            Queue MP4 export
          </Button>
          <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
            Timeline video stays browser-side for preview. Backend work is reserved for queued export and Demucs HQ jobs.
          </div>
        </div>
      ) : null}
      {activePanel === 'images' ? (
        <div className="space-y-3">
          <UploadDropzone
            accept={IMAGE_ACCEPT}
            multiple
            label="Import artwork"
            hint="Posters, backgrounds, and product shots"
            onFilesSelected={(files) => { void handleImageFilesSelected(files); }}
          />
          <Button size="sm" variant="secondary" icon={<ImageIcon size={14} />} onClick={() => imageImportInputRef.current?.click()}>
            Browse images
          </Button>
          <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
            {imageAssets.length} image layer{imageAssets.length === 1 ? '' : 's'} are ready for stage placement and export.
          </div>
        </div>
      ) : null}
      {activePanel === 'elements' ? (
        <div className="grid gap-2">
          {Object.entries(LAB_ELEMENT_PRESETS).map(([presetKey, preset]) => (
            <button
              key={presetKey}
              type="button"
              onClick={() => handleInsertElement(presetKey as keyof typeof LAB_ELEMENT_PRESETS)}
              className={`flex items-center justify-between rounded-2xl border px-3 py-3 text-left ${
                isDarkUi ? 'border-slate-800 bg-slate-950 text-slate-200 hover:border-slate-700' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
              }`}
            >
              <span className="text-sm font-semibold">{presetKey.replace(/_/g, ' ')}</span>
              <span
                className="h-5 w-10 rounded-full border"
                style={{ background: preset.fill, borderColor: preset.stroke || 'transparent' }}
              />
            </button>
          ))}
        </div>
      ) : null}
      {activePanel === 'record' ? (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="sm" variant="secondary" icon={<Mic size={14} />} onClick={() => { void startRecording('audio'); }}>
              {recordingState?.source === 'audio' ? 'Stop mic capture' : 'Record audio'}
            </Button>
            <Button size="sm" variant="secondary" icon={<Camera size={14} />} onClick={() => { void startRecording('camera'); }}>
              {recordingState?.source === 'camera' ? 'Stop camera capture' : 'Record camera'}
            </Button>
            <Button size="sm" variant="ghost" icon={<MonitorUp size={14} />} onClick={() => { void startRecording('screen'); }}>
              {recordingState?.source === 'screen' ? 'Stop screen capture' : 'Record screen'}
            </Button>
            <Button size="sm" variant="ghost" icon={<Layers3 size={14} />} onClick={() => { void startRecording('screen_camera'); }}>
              {recordingState?.source === 'screen_camera' ? 'Stop screen + mic' : 'Record screen + mic'}
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Button size="sm" variant="ghost" onClick={() => { void handleRecordProbe('audio'); }}>Check microphone</Button>
            <Button size="sm" variant="ghost" onClick={() => { void handleRecordProbe('camera'); }}>Check camera</Button>
            <Button size="sm" variant="ghost" onClick={() => { void handleRecordProbe('screen'); }}>Check screen share</Button>
          </div>
          <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-gray-200 bg-white text-gray-600'}`}>
            {recordingState
              ? `Recording ${recordingState.source.replace(/_/g, ' ')} locally for ${formatMs(recordingElapsedMs)}.`
              : recordHint}
          </div>
        </div>
      ) : null}
      {activePanel === 'tts' ? (
        <div className="space-y-3">
          <select value={ttsVoiceId} onChange={(event) => setTtsVoiceId(event.target.value)} className={`h-10 w-full rounded-2xl border px-3 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-gray-200 bg-white text-gray-800'}`}>
            {LAB_TTS_VOICE_OPTIONS.map((voice) => (
              <option key={voice} value={voice}>{voice}</option>
            ))}
          </select>
          <textarea value={ttsText} onChange={(event) => setTtsText(event.target.value)} rows={6} className={`w-full rounded-2xl border px-3 py-2 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-gray-200 bg-white text-gray-800'}`} />
          <Button size="sm" variant="secondary" icon={<Sparkles size={14} />} onClick={() => { void handleCreateTtsClip(); }}>
            Generate narration clip
          </Button>
        </div>
      ) : null}
    </div>
  );

  const handleRefreshPreview = async () => {
    try {
      const blob = await runPreviewJob(state.session.clips, false);
      if (!blob) {
        onToast('Add at least one audio clip to build a preview mix.', 'info');
        return;
      }
      onToast('Preview mix refreshed locally.', 'success');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onToast(error instanceof Error ? error.message : 'Preview refresh failed.', 'error');
    }
  };

  const shellGridClass = mode === 'desktop'
    ? 'xl:grid-cols-[280px_minmax(0,1fr)_320px]'
    : mode === 'tablet'
      ? 'lg:grid-cols-[280px_minmax(0,1fr)]'
      : 'grid-cols-1';

  const inspectorContent = (
    <div className="space-y-4">
      <div>
        <div className={`text-xs font-bold uppercase tracking-[0.14em] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Inspector</div>
        <div className={`mt-1 text-lg font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>{selectedClip?.label || selectedAsset?.name || 'Nothing selected'}</div>
        <div className={`text-sm ${isDarkUi ? 'text-slate-400' : 'text-gray-600'}`}>
          {selectedClip ? 'Non-destructive clip controls for fast local editing.' : 'Select a clip to tune gain, trim, fades, speed, pitch, EQ, and cleanup.'}
        </div>
      </div>

      {selectedClip ? (
        <div className="space-y-3">
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Start</div>
            <input type="range" min={0} max={timelineDurationMs} value={selectedClip.startMs} onChange={(event) => dispatch({ type: 'set-selected-clip-start', startMs: Number(event.target.value) })} className="w-full" />
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Trim In</div>
            <input type="range" min={0} max={Math.max(100, selectedAsset?.durationMs || selectedClip.trimEndMs)} value={selectedClip.trimStartMs} onChange={(event) => dispatch({ type: 'set-selected-clip-trim-start', trimStartMs: Number(event.target.value) })} className="w-full" />
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Trim Out</div>
            <input type="range" min={selectedClip.trimStartMs + 50} max={Math.max(selectedClip.trimStartMs + 50, selectedAsset?.durationMs || selectedClip.trimEndMs)} value={selectedClip.trimEndMs} onChange={(event) => dispatch({ type: 'set-selected-clip-trim-end', trimEndMs: Number(event.target.value) })} className="w-full" />
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Gain</div>
            <input type="range" min={0} max={2} step={0.01} value={selectedClip.gain} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { gain: Number(event.target.value) } })} className="w-full" />
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Speed</div>
            <input type="range" min={0.5} max={1.75} step={0.01} value={selectedClip.playbackRate} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { playbackRate: Number(event.target.value) } })} className="w-full" />
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Pitch</div>
            <input type="range" min={-6} max={6} step={1} value={selectedClip.pitchSemitones} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { pitchSemitones: Number(event.target.value) } })} className="w-full" />
          </label>
          <div className={`grid gap-3 ${isPhone ? 'grid-cols-1' : 'grid-cols-2'}`}>
            <label className="block">
              <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Fade In</div>
              <input type="range" min={0} max={4000} step={50} value={selectedClip.fadeInMs} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { fadeInMs: Number(event.target.value) } })} className="w-full" />
            </label>
            <label className="block">
              <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Fade Out</div>
              <input type="range" min={0} max={4000} step={50} value={selectedClip.fadeOutMs} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { fadeOutMs: Number(event.target.value) } })} className="w-full" />
            </label>
          </div>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>EQ preset</div>
            <select value={selectedClip.eqPreset} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { eqPreset: event.target.value as LabClip['eqPreset'] } })} className={`h-10 w-full rounded-xl border px-3 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-200' : 'border-gray-200 bg-white text-gray-700'}`}>
              <option value="flat">Flat</option>
              <option value="warm">Warm</option>
              <option value="presence">Presence</option>
              <option value="broadcast">Broadcast</option>
            </select>
          </label>
          <label className="block">
            <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Light denoise</div>
            <input type="range" min={0} max={1} step={0.05} value={selectedClip.denoiseAmount} onChange={(event) => dispatch({ type: 'patch-selected-clip', patch: { denoiseAmount: Number(event.target.value) } })} className="w-full" />
          </label>
          <div className={`grid gap-2 ${isPhone ? 'grid-cols-1' : 'grid-cols-2'}`}>
            <button type="button" onClick={() => dispatch({ type: 'patch-selected-clip', patch: { muted: !selectedClip.muted } })} className={`rounded-xl border px-3 py-3 text-xs font-semibold ${selectedClip.muted ? (isDarkUi ? 'border-rose-500/35 bg-rose-500/10 text-rose-200' : 'border-rose-200 bg-rose-50 text-rose-700') : (isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-300' : 'border-gray-200 bg-white text-gray-600')}`}>
              {selectedClip.muted ? 'Muted' : 'Mute clip'}
            </button>
            <button type="button" onClick={() => dispatch({ type: 'patch-selected-clip', patch: { solo: !selectedClip.solo } })} className={`rounded-xl border px-3 py-3 text-xs font-semibold ${selectedClip.solo ? (isDarkUi ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-700') : (isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-300' : 'border-gray-200 bg-white text-gray-600')}`}>
              {selectedClip.solo ? 'Soloed' : 'Solo clip'}
            </button>
          </div>
          <button type="button" onClick={() => dispatch({ type: 'patch-selected-clip', patch: { normalize: !selectedClip.normalize } })} className={`w-full rounded-xl border px-3 py-3 text-xs font-semibold ${selectedClip.normalize ? (isDarkUi ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-100' : 'border-cyan-200 bg-cyan-50 text-cyan-700') : (isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-300' : 'border-gray-200 bg-white text-gray-600')}`}>
            {selectedClip.normalize ? 'Clip normalize enabled' : 'Enable clip normalize'}
          </button>
          {selectedClipAsset && isVisualAssetKind(selectedClipAsset.kind) ? (
            <div className={`space-y-3 rounded-2xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-300' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
              <div className="text-xs font-bold uppercase tracking-[0.14em] text-cyan-500">Stage</div>
              <label className="block">
                <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Horizontal position</div>
                <input type="range" min={0} max={100} step={1} value={selectedClip.stageTransform.xPercent} onChange={(event) => handleUpdateSelectedClipTransform({ xPercent: Number(event.target.value) })} className="w-full" />
              </label>
              <label className="block">
                <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Vertical position</div>
                <input type="range" min={0} max={100} step={1} value={selectedClip.stageTransform.yPercent} onChange={(event) => handleUpdateSelectedClipTransform({ yPercent: Number(event.target.value) })} className="w-full" />
              </label>
              <div className={`grid gap-3 ${isPhone ? 'grid-cols-1' : 'grid-cols-2'}`}>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Width</div>
                  <input type="range" min={6} max={100} step={1} value={selectedClip.stageTransform.widthPercent} onChange={(event) => handleUpdateSelectedClipTransform({ widthPercent: Number(event.target.value) })} className="w-full" />
                </label>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Height</div>
                  <input type="range" min={6} max={100} step={1} value={selectedClip.stageTransform.heightPercent} onChange={(event) => handleUpdateSelectedClipTransform({ heightPercent: Number(event.target.value) })} className="w-full" />
                </label>
              </div>
              <div className={`grid gap-3 ${isPhone ? 'grid-cols-1' : 'grid-cols-3'}`}>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Scale</div>
                  <input type="range" min={0.2} max={2.4} step={0.05} value={selectedClip.stageTransform.scale} onChange={(event) => handleUpdateSelectedClipTransform({ scale: Number(event.target.value) })} className="w-full" />
                </label>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Rotation</div>
                  <input type="range" min={-180} max={180} step={1} value={selectedClip.stageTransform.rotationDeg} onChange={(event) => handleUpdateSelectedClipTransform({ rotationDeg: Number(event.target.value) })} className="w-full" />
                </label>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Opacity</div>
                  <input type="range" min={0.1} max={1} step={0.01} value={selectedClip.stageTransform.opacity} onChange={(event) => handleUpdateSelectedClipTransform({ opacity: Number(event.target.value) })} className="w-full" />
                </label>
              </div>
              <label className="block">
                <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Layer order</div>
                <input type="range" min={0} max={100} step={1} value={selectedClip.stageTransform.zIndex} onChange={(event) => handleUpdateSelectedClipTransform({ zIndex: Number(event.target.value) })} className="w-full" />
              </label>
            </div>
          ) : null}
          {selectedAsset?.kind === 'text' && selectedAsset.textStyle ? (
            <div className="space-y-3">
              <textarea value={selectedAsset.textStyle.text} onChange={(event) => {
                dispatch({ type: 'update-asset', assetId: selectedAsset.id, patch: { textStyle: { ...selectedAsset.textStyle!, text: event.target.value } } });
                setTextDraft(event.target.value);
              }} rows={4} className={`w-full rounded-2xl border px-3 py-2 text-sm ${isDarkUi ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-gray-200 bg-white text-gray-800'}`} />
              <div className={`grid gap-3 ${isPhone ? 'grid-cols-1' : 'grid-cols-2'}`}>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Text color</div>
                  <input type="color" value={selectedAsset.textStyle.color} onChange={(event) => dispatch({ type: 'update-asset', assetId: selectedAsset.id, patch: { textStyle: { ...selectedAsset.textStyle!, color: event.target.value } } })} className="h-10 w-full rounded-xl border border-transparent bg-transparent" />
                </label>
                <label className="block">
                  <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Background</div>
                  <input type="color" value={(selectedAsset.textStyle.backgroundColor || '#000000').slice(0, 7)} onChange={(event) => dispatch({ type: 'update-asset', assetId: selectedAsset.id, patch: { textStyle: { ...selectedAsset.textStyle!, backgroundColor: event.target.value } } })} className="h-10 w-full rounded-xl border border-transparent bg-transparent" />
                </label>
              </div>
            </div>
          ) : null}
          {selectedAsset?.kind === 'element' && selectedAsset.elementStyle ? (
            <div className={`grid gap-3 ${isPhone ? 'grid-cols-1' : 'grid-cols-2'}`}>
              <label className="block">
                <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Fill</div>
                <input type="color" value={selectedAsset.elementStyle.fill.slice(0, 7)} onChange={(event) => dispatch({ type: 'update-asset', assetId: selectedAsset.id, patch: { elementStyle: { ...selectedAsset.elementStyle!, fill: event.target.value } } })} className="h-10 w-full rounded-xl border border-transparent bg-transparent" />
              </label>
              <label className="block">
                <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Stroke</div>
                <input type="color" value={(selectedAsset.elementStyle.stroke || '#ffffff').slice(0, 7)} onChange={(event) => dispatch({ type: 'update-asset', assetId: selectedAsset.id, patch: { elementStyle: { ...selectedAsset.elementStyle!, stroke: event.target.value } } })} className="h-10 w-full rounded-xl border border-transparent bg-transparent" />
              </label>
            </div>
          ) : null}
        </div>
      ) : (
        <div className={`rounded-2xl border border-dashed p-4 text-sm ${isDarkUi ? 'border-slate-800 text-slate-500' : 'border-gray-200 text-gray-500'}`}>
          Import media, add a text or image layer, or start a browser recording to bring the editor to life.
        </div>
      )}

      <div className={`rounded-2xl border p-3 text-xs ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-400' : 'border-gray-200 bg-gray-50 text-gray-600'}`}>
        <div className="font-semibold">Production guardrails</div>
        <ul className="mt-2 space-y-1">
          <li>Preview, actions, and export each run on their own controller so quick tasks do not cancel active playback work.</li>
          <li>Large source media stays in IndexedDB instead of localStorage.</li>
          <li>Demucs and MP4 finalization stay queued so the 2 vCPU backend remains responsive.</li>
        </ul>
      </div>

      <div className="grid gap-2">
        <Button size="sm" variant="ghost" onClick={handleRemoveSelectedAsset} disabled={!selectedAsset}>
          Remove selected asset
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { void handleCancelActiveWork(); }} disabled={!state.job || state.job.status !== 'running'}>
          Cancel active work
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <audio ref={previewAudioRef} src={previewUrl} className="hidden" />
      <input
        ref={audioImportInputRef}
        type="file"
        accept={AUDIO_ACCEPT}
        multiple
        onChange={handleAudioInputChange}
        className="hidden"
      />
      <input
        ref={videoImportInputRef}
        type="file"
        accept={VIDEO_ACCEPT}
        multiple
        onChange={handleVideoInputChange}
        className="hidden"
        disabled={!activeCapabilities.videoImportEnabled}
      />
      <input
        ref={imageImportInputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        onChange={handleImageInputChange}
        className="hidden"
      />

      <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className={`text-xs font-bold uppercase tracking-[0.14em] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Lab</div>
            <div className={`mt-1 text-2xl font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>Editor shell with browser-first orchestration</div>
            <div className={`mt-1 text-sm ${isDarkUi ? 'text-slate-400' : 'text-gray-600'}`}>
              Clideo-style layout, WebGPU-first preview, and backend-safe Demucs/TTS queueing for a 2 vCPU deployment.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${isDarkUi ? 'bg-cyan-500/10 text-cyan-100' : 'bg-cyan-50 text-cyan-700'}`}>{runtimeState.runtimeBadge}</span>
            <span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${isDarkUi ? 'bg-slate-900 text-slate-300' : 'bg-gray-100 text-gray-700'}`}>{runtimeState.deviceTier} tier</span>
            <span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${isDarkUi ? 'bg-slate-900 text-slate-300' : 'bg-gray-100 text-gray-700'}`}>{runtimeState.previewQualityLevel} preview</span>
            <Button size="sm" variant="secondary" icon={<Sparkles size={14} />} onClick={() => { void handleExportMix(); }}>
              Export WAV
            </Button>
            <Button size="sm" variant="secondary" icon={<Video size={14} />} onClick={() => { void handleExportWebm(); }}>
              Export WebM
            </Button>
            <Button size="sm" variant="ghost" icon={<Cpu size={14} />} onClick={() => { void handleQueueMp4Export(); }}>
              Queue MP4
            </Button>
          </div>
        </div>
      </SectionCard>

      <div className={`grid gap-5 ${shellGridClass}`} data-testid="lab-shell">
        <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {LAB_PANELS.map((panel) => (
                <button
                  key={panel.id}
                  type="button"
                  onClick={() => setActivePanel(panel.id)}
                  className={`rounded-2xl border px-3 py-2 text-left text-xs font-semibold transition ${
                    activePanel === panel.id
                      ? isDarkUi
                        ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-100'
                        : 'border-cyan-300 bg-cyan-50 text-cyan-700'
                      : isDarkUi
                        ? 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                  }`}
                >
                  {panel.label}
                </button>
              ))}
            </div>

            <div className={`rounded-3xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
              {panelContent}
            </div>

            <details className={`rounded-2xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-900/70' : 'border-gray-200 bg-gray-50'}`} {...(!isPhone ? { open: true } : {})}>
              <summary className={`cursor-pointer list-none text-xs font-bold uppercase tracking-[0.14em] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>
                Library ({state.session.assets.length})
              </summary>
              <div className="mt-3 space-y-2">
                {state.session.assets.length === 0 ? (
                  <div className={`rounded-xl border border-dashed p-3 text-xs ${isDarkUi ? 'border-slate-700 text-slate-500' : 'border-gray-200 text-gray-500'}`}>
                    Imported assets and generated layers appear here with instant access to the Lab timeline.
                  </div>
                ) : null}
                {state.session.assets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      dispatch({ type: 'set-selected-asset', assetId: asset.id });
                      const firstClip = state.session.clips.find((clip) => clip.assetId === asset.id);
                      if (firstClip) {
                        dispatch({ type: 'set-selected-clip', clipId: firstClip.id });
                        handleSeek(firstClip.startMs);
                      }
                    }}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                      state.selectedAssetId === asset.id
                        ? isDarkUi
                          ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-100'
                          : 'border-cyan-200 bg-cyan-50 text-cyan-700'
                        : isDarkUi
                          ? 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{asset.name}</span>
                      <span className={`block text-[11px] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>{asset.kind.toUpperCase()} | {formatMs(asset.durationMs)}</span>
                    </span>
                    {asset.kind === 'audio' ? <Music2 size={14} /> : asset.kind === 'image' ? <ImageIcon size={14} /> : asset.kind === 'text' ? <Type size={14} /> : asset.kind === 'element' ? <Shapes size={14} /> : <Film size={14} />}
                  </button>
                ))}
              </div>
            </details>
          </div>
        </SectionCard>

        <div className="space-y-5">
          <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
            <div className={`${isPhone ? 'sticky top-3 z-10 -mx-3 rounded-2xl px-3 py-3 backdrop-blur' : ''} flex flex-wrap items-center justify-between gap-3 border-b pb-3 ${isDarkUi ? 'border-slate-800 bg-slate-950/90' : 'border-gray-200 bg-white/90'}`}>
              <div>
                <div className={`text-xs font-bold uppercase tracking-[0.14em] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Preview</div>
                <div className={`mt-1 text-lg font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>{selectedAsset?.name || 'Lab stage preview'}</div>
                <div className={`text-sm ${isDarkUi ? 'text-slate-400' : 'text-gray-600'}`}>{state.session.canvas.label} | {state.session.canvas.aspectLabel} | {clipSummaryLabel}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" icon={isTransportPlaying ? <Pause size={14} /> : <Play size={14} />} onClick={() => { void handleTogglePlayback(); }} disabled={!previewUrl && !activeStageEntries.length && !state.session.clips.length}>
                  {isTransportPlaying ? 'Pause' : 'Play'}
                </Button>
                <Button size="sm" variant="ghost" icon={<Waves size={14} />} onClick={() => { void handleRefreshPreview(); }} disabled={!state.session.clips.some((clip) => pcmDataByAssetIdRef.current.has(clip.assetId))}>
                  Refresh preview
                </Button>
                <Button size="sm" variant="secondary" icon={<Sparkles size={14} />} onClick={() => { void handleExportMix(); }}>
                  Export WAV
                </Button>
                <Button size="sm" variant="secondary" icon={<Video size={14} />} onClick={() => { void handleExportWebm(); }}>
                  Export WebM
                </Button>
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={handleRemoveSelectedClip} disabled={!selectedClip}>
                  Delete clip
                </Button>
                {isPhone ? (
                  <Button size="sm" variant="secondary" onClick={() => setMobileInspectorOpen((open) => !open)}>
                    {mobileInspectorOpen ? 'Hide inspector' : 'Inspector'}
                  </Button>
                ) : null}
              </div>
            </div>

            <div className={`mt-4 grid gap-4 ${mode === 'desktop' ? 'lg:grid-cols-[minmax(0,1fr)_280px]' : 'grid-cols-1'}`}>
              <div className={`rounded-3xl border p-3 ${isDarkUi ? 'border-slate-800 bg-black/40' : 'border-gray-200 bg-gray-50'}`}>
                <div
                  ref={previewStageRef}
                  data-testid="lab-stage"
                  className="overflow-hidden rounded-2xl border"
                  style={{
                    aspectRatio: `${state.session.canvas.width}/${state.session.canvas.height}`,
                    background: state.session.canvas.background,
                    borderColor: isDarkUi ? 'rgba(30, 41, 59, 0.9)' : 'rgba(229, 231, 235, 1)',
                  }}
                >
                  <div className="relative h-full w-full">
                    {activeStageEntries.map((entry) => {
                      const sharedStyle = buildStageStyle(entry.clip.stageTransform);
                      if ((entry.asset.kind === 'video' || entry.asset.kind === 'recording') && entry.asset.objectUrl) {
                        return (
                          <video
                            key={entry.clip.id}
                            ref={(element) => {
                              stageVideoRefs.current[entry.clip.id] = element;
                            }}
                            src={entry.asset.objectUrl}
                            poster={entry.asset.posterUrl}
                            className="absolute bg-black object-cover"
                            style={sharedStyle}
                            playsInline
                            muted
                          />
                        );
                      }
                      if (entry.asset.kind === 'image' && entry.asset.objectUrl) {
                        return (
                          <img
                            key={entry.clip.id}
                            src={entry.asset.objectUrl}
                            alt={entry.asset.name}
                            className="absolute object-cover"
                            style={sharedStyle}
                          />
                        );
                      }
                      if (entry.asset.kind === 'text' && entry.asset.textStyle) {
                        return (
                          <div
                            key={entry.clip.id}
                            className="absolute flex items-center justify-center px-4"
                            style={{
                              ...sharedStyle,
                              color: entry.asset.textStyle.color,
                              background: entry.asset.textStyle.backgroundColor || 'transparent',
                              fontFamily: entry.asset.textStyle.fontFamily,
                              fontSize: `${Math.max(16, entry.asset.textStyle.fontSize * (state.session.canvas.height / 1080))}px`,
                              fontWeight: entry.asset.textStyle.fontWeight,
                              lineHeight: String(entry.asset.textStyle.lineHeight),
                              letterSpacing: `${entry.asset.textStyle.letterSpacing}px`,
                              textAlign: entry.asset.textStyle.textAlign,
                              textShadow: entry.asset.textStyle.shadow ? '0 10px 24px rgba(15,23,42,0.32)' : undefined,
                            }}
                          >
                            <span className="block w-full">{entry.asset.textStyle.text}</span>
                          </div>
                        );
                      }
                      if (entry.asset.kind === 'element' && entry.asset.elementStyle) {
                        return (
                          <div
                            key={entry.clip.id}
                            className="absolute"
                            style={{
                              ...sharedStyle,
                              borderRadius: entry.asset.elementStyle.shape === 'circle'
                                ? '9999px'
                                : entry.asset.elementStyle.shape === 'pill'
                                  ? '9999px'
                                  : `${Math.max(8, entry.asset.elementStyle.radius || 18)}px`,
                              background: entry.asset.elementStyle.shape === 'frame' ? 'transparent' : entry.asset.elementStyle.fill,
                              border: `${entry.asset.elementStyle.strokeWidth || 0}px solid ${entry.asset.elementStyle.stroke || 'transparent'}`,
                            }}
                          />
                        );
                      }
                      return null;
                    })}
                    {activeStageEntries.length === 0 ? (
                      <div className={`flex h-full items-center justify-center border border-dashed ${isDarkUi ? 'border-slate-800 text-slate-500' : 'border-gray-200 text-gray-500'}`}>
                        <div className="text-center">
                          <Waves size={28} className="mx-auto mb-2" />
                          <div className="text-sm font-semibold">{previewUrl ? 'Mix preview ready' : (selectedClip ? 'Move the playhead into the selected clip to see it on stage.' : 'Import media or add overlays to build the stage.')}</div>
                          <div className="mt-1 text-xs">All editing and rendering stays on the client device.</div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  <label className="block">
                    <div className={`mb-1 text-xs font-semibold ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Playhead</div>
                    <input
                      type="range"
                      min={0}
                      max={timelineDurationMs}
                      value={Math.min(timelineDurationMs, state.session.transport.playheadMs)}
                      onChange={(event) => handleSeek(Number(event.target.value))}
                      className="w-full"
                    />
                  </label>
                  <div className={`flex items-center justify-between text-xs ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>
                    <span>{formatMs(state.session.transport.playheadMs)}</span>
                    <span>{formatMs(timelineDurationMs)}</span>
                  </div>
                </div>
              </div>

              <details className="space-y-3" {...(!isPhone ? { open: true } : {})}>
                <summary className={`cursor-pointer list-none rounded-2xl border px-3 py-2 text-sm font-semibold ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-200' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
                  Tools & capabilities
                </summary>
                <div className={`mt-3 rounded-2xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-300' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold">Runtime</div>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${isDarkUi ? 'bg-indigo-500/10 text-indigo-200' : 'bg-indigo-50 text-indigo-700'}`}>{runtimeState.deviceTier}</span>
                  </div>
                  <div className="mt-2 text-xs">{activeCapabilities.detail}</div>
                  {!autoPreviewAllowed && (
                    <div className={`mt-3 rounded-xl px-3 py-2 text-[11px] ${isDarkUi ? 'bg-amber-500/10 text-amber-100' : 'bg-amber-50 text-amber-700'}`}>
                      Auto preview is paused on this device/profile to keep Lab responsive. Use Refresh preview when needed.
                    </div>
                  )}
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Browser: {runtimeState.effectiveBrowserMode === 'webgpu_active' ? 'WebGPU active' : 'CPU fallback'}</div>
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Backend: {runtimeState.effectiveBackendMode}</div>
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Preview: {runtimeState.previewQualityLevel}</div>
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Export route: {exportExecutionMode === 'browser_local' ? 'Browser local' : 'Queue finalization'}</div>
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Separator queue: {backendSeparationJob?.status || 'idle'}</div>
                    <div className={`rounded-xl px-2 py-1 ${isDarkUi ? 'bg-slate-950 text-slate-400' : 'bg-white text-gray-600'}`}>Export queue: {backendExportJob?.status || 'idle'}</div>
                  </div>
                </div>

                <div className={`rounded-2xl border p-3 ${isDarkUi ? 'border-slate-800 bg-slate-900/70 text-slate-300' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
                  <div className="font-semibold">Fast actions</div>
                  <div className="mt-3 grid gap-2">
                    <Button size="sm" variant="secondary" icon={<Scissors size={14} />} onClick={() => dispatch({ type: 'split-selected-clip' })} disabled={!selectedClip}>
                      Split at playhead
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Sparkles size={14} />} onClick={() => dispatch({ type: 'duplicate-selected-clip' })} disabled={!selectedClip}>
                      Duplicate clip
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Film size={14} />} onClick={() => { void handleExtractVideoAudio(); }} disabled={!(selectedAsset?.kind === 'video' || selectedAsset?.kind === 'recording') || !showAdvancedTools}>
                      Extract audio from video
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Music2 size={14} />} onClick={() => { void runStemAction(); }} disabled={!selectedAudioAsset || !showAdvancedTools}>
                      Quick separate in browser
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => { void runStemAction('voice'); }} disabled={!selectedAudioAsset || !showAdvancedTools}>
                      Export quick vocals
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => { void runStemAction('background'); }} disabled={!selectedAudioAsset || !showAdvancedTools}>
                      Export quick instrumental
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Cpu size={14} />} onClick={() => { void runBackendStemAction('insert'); }} disabled={!selectedSeparationAsset}>
                      Queue Demucs HQ insert
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Video size={14} />} onClick={() => { void handleQueueMp4Export(); }}>
                      Queue MP4 final export
                    </Button>
                  </div>
                </div>
              </details>
            </div>
          </SectionCard>

          <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
            <div className={`${isPhone ? 'sticky top-24 z-10 -mx-3 rounded-2xl px-3 py-3 backdrop-blur' : ''} flex flex-wrap items-center justify-between gap-3 border-b pb-3 ${isDarkUi ? 'border-slate-800 bg-slate-950/90' : 'border-gray-200 bg-white/90'}`}>
              <div>
                <div className={`text-xs font-bold uppercase tracking-[0.14em] ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>Timeline</div>
                <div className={`mt-1 text-lg font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>{state.session.clips.length} clips | {audioAssets.length} audio | {videoAssets.length} video/record | {textAssets.length + imageAssets.length + elementAssets.length} visual overlays</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'undo' })} disabled={!state.historyPast.length}>Undo</Button>
                <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'redo' })} disabled={!state.historyFuture.length}>Redo</Button>
                <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'set-zoom', zoomLevel: state.session.transport.zoomLevel - 0.25 })}>-</Button>
                <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'set-zoom', zoomLevel: state.session.transport.zoomLevel + 0.25 })}>+</Button>
                {isPhone ? (
                  <Button size="sm" variant="secondary" onClick={() => setMobileInspectorOpen(true)} disabled={!selectedClip && !selectedAsset}>
                    Inspector
                  </Button>
                ) : null}
              </div>
            </div>

            <div ref={timelineScrollRef} className="mt-4 overflow-x-auto pb-2" data-testid="lab-timeline-scroll">
              <div className="relative min-h-[320px]" style={{ width: `${timelineWidth}px` }}>
                <div
                  className={`absolute inset-y-0 w-px ${isDarkUi ? 'bg-cyan-400/70' : 'bg-cyan-500'}`}
                  style={{ left: `${(state.session.transport.playheadMs / timelineDurationMs) * timelineWidth}px` }}
                />
                {state.session.tracks.map((track) => (
                  <div key={track.id} className={`mb-3 rounded-2xl border ${isDarkUi ? 'border-slate-800 bg-slate-900/70' : 'border-gray-200 bg-gray-50'}`}>
                    <div className={`flex items-center justify-between px-3 py-2 text-sm font-semibold ${isDarkUi ? 'text-slate-200' : 'text-gray-800'}`}>
                      <span>{track.name}</span>
                      <span className={`text-[11px] ${isDarkUi ? 'text-slate-500' : 'text-gray-500'}`}>{track.role}</span>
                    </div>
                    <div
                      className="relative h-20 cursor-pointer"
                      onClick={(event) => {
                        const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect();
                        const offset = Math.max(0, event.clientX - rect.left);
                        const ratio = rect.width <= 0 ? 0 : offset / rect.width;
                        handleSeek(Math.round(ratio * timelineDurationMs));
                      }}
                    >
                      {state.session.clips.filter((clip) => clip.trackId === track.id).map((clip) => {
                        const asset = state.session.assets.find((item) => item.id === clip.assetId);
                        const durationMs = getClipDurationMs(clip);
                        const left = (clip.startMs / timelineDurationMs) * timelineWidth;
                        const width = Math.max(76, (durationMs / timelineDurationMs) * timelineWidth);
                        const peaks = activeCapabilities.waveformDetail === 'full' && !isPhone
                          ? asset?.waveform?.detail || asset?.waveform?.coarse || []
                          : asset?.waveform?.coarse || [];
                        return (
                          <button
                            key={clip.id}
                            type="button"
                            ref={(element) => {
                              clipButtonRefs.current[clip.id] = element;
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              dispatch({ type: 'set-selected-clip', clipId: clip.id });
                              dispatch({ type: 'set-selected-asset', assetId: clip.assetId });
                              handleSeek(clip.startMs);
                            }}
                            className={`absolute top-2 h-16 overflow-hidden rounded-2xl border px-3 py-2 text-left shadow-sm transition ${
                              state.selectedClipId === clip.id
                                ? isDarkUi
                                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-50'
                                  : 'border-cyan-300 bg-cyan-50 text-cyan-700'
                                : isDarkUi
                                  ? 'border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-600'
                                  : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                            }`}
                            style={{ left: `${left}px`, width: `${width}px` }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-bold">{clip.label}</span>
                              <span className="text-[10px] opacity-70">{formatMs(durationMs)}</span>
                            </div>
                            <div className="mt-2 flex h-6 items-end gap-[2px]">
                              {(peaks.slice(0, activeCapabilities.waveformDetail === 'full' && !isPhone ? 40 : 24).length ? peaks.slice(0, activeCapabilities.waveformDetail === 'full' && !isPhone ? 40 : 24) : [0.35, 0.5, 0.25, 0.62, 0.44]).map((peak, index) => (
                                <span
                                  key={`${clip.id}_${index}`}
                                  className={`w-1 rounded-full ${state.selectedClipId === clip.id ? (isDarkUi ? 'bg-cyan-300/70' : 'bg-cyan-500/70') : (isDarkUi ? 'bg-slate-400/60' : 'bg-gray-400/60')}`}
                                  style={{ height: `${Math.max(18, peak * 100)}%` }}
                                />
                              ))}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </SectionCard>
        </div>

        {mode === 'desktop' ? (
          <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
            {inspectorContent}
          </SectionCard>
        ) : null}
      </div>

      {mode === 'tablet' ? (
        <SectionCard className={`rounded-3xl ${shellCardPadding} ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
          {inspectorContent}
        </SectionCard>
      ) : null}

      {isPhone && mobileInspectorOpen ? (
        <div className="fixed inset-0 z-40 flex items-end">
          <button
            type="button"
            aria-label="Close Lab inspector"
            className="absolute inset-0 bg-slate-950/55"
            onClick={() => setMobileInspectorOpen(false)}
          />
          <SectionCard className={`relative max-h-[78vh] w-full overflow-auto rounded-t-3xl border-x-0 border-b-0 px-4 py-4 ${isDarkUi ? 'border-slate-800 bg-slate-950' : 'border-gray-200 bg-white'}`} data-testid="lab-mobile-inspector">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className={`text-sm font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>Quick Inspector</div>
              <Button size="sm" variant="ghost" onClick={() => setMobileInspectorOpen(false)}>
                Close
              </Button>
            </div>
            {inspectorContent}
          </SectionCard>
        </div>
      ) : null}

      {state.job && (
        <SectionCard className={`rounded-2xl px-4 py-3 ${isDarkUi ? 'border-slate-800 bg-slate-950/80' : 'border-gray-200 bg-white'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className={`text-sm font-semibold ${isDarkUi ? 'text-slate-100' : 'text-gray-900'}`}>{state.job.message}</div>
              <div className={`text-xs ${isDarkUi ? 'text-slate-400' : 'text-gray-500'}`}>
                {state.job.runtime ? `${state.job.runtime} | ` : ''}{state.job.status.toUpperCase()}
                {state.job.error ? ` | ${state.job.error}` : ''}
              </div>
            </div>
            <div className={`min-w-[160px] rounded-full border p-1 ${isDarkUi ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-gray-50'}`}>
              <div
                className={`h-2 rounded-full transition-all ${state.job.status === 'error' ? 'bg-rose-500' : 'bg-cyan-500'}`}
                style={{ width: `${Math.max(4, Math.min(100, state.job.progressPct || 0))}%` }}
              />
            </div>
          </div>
        </SectionCard>
      )}
    </div>
  );
};

export default LabTabContent;
