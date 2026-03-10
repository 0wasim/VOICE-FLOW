import React from 'react';
import { ChevronLeft, ChevronRight, Home, Languages, Pause, Play, Save, Settings2, Sparkles, UploadCloud, Users, Volume2, Waves } from 'lucide-react';
import type { VoiceOption, WorkspaceLayoutMode } from '../../../../types';
import type { ReaderCatalogItem, ReaderSession } from '../../../../types';
import type { PlaylistItem } from './readerTypes';

interface ReaderPlayerDockProps {
  layoutMode: WorkspaceLayoutMode;
  session: ReaderSession | null;
  selectedItem: ReaderCatalogItem | null;
  activeItem: PlaylistItem | null;
  speechProgressPct: number;
  isSpeechPlaying: boolean;
  isSpeechBuffering: boolean;
  activeQueueIndex: number;
  playlistLength: number;
  warningCountdown: string;
  billingLabel: string;
  audioEngine: 'tts_hd' | 'native_audio_dialog';
  audioEngineStatus: string;
  narratorVoiceId: string;
  multiSpeakerEnabled: boolean;
  voiceOptions: VoiceOption[];
  onTransportToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onGoHome: () => void;
  onOpenTools: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
  onOpenTranslator: () => void;
  onOpenDetected: () => void;
  onOpenCast: () => void;
  onToggleNativeAudio: () => void;
  onNarratorVoiceChange: (value: string) => void;
  onToggleMultiSpeaker: () => void;
  onSavepoint: () => void;
  onClose: () => void;
}

export const ReaderPlayerDock: React.FC<ReaderPlayerDockProps> = ({
  layoutMode,
  session,
  selectedItem,
  activeItem,
  speechProgressPct,
  isSpeechPlaying,
  isSpeechBuffering,
  activeQueueIndex,
  playlistLength,
  warningCountdown,
  billingLabel,
  audioEngine,
  audioEngineStatus,
  narratorVoiceId,
  multiSpeakerEnabled,
  voiceOptions,
  onTransportToggle,
  onPrev,
  onNext,
  onGoHome,
  onOpenTools,
  onOpenImport,
  onOpenSettings,
  onOpenTranslator,
  onOpenDetected,
  onOpenCast,
  onToggleNativeAudio,
  onNarratorVoiceChange,
  onToggleMultiSpeaker,
  onSavepoint,
  onClose,
}) => {
  const title = activeItem?.title || session?.title || selectedItem?.title || 'Reader Dock';
  const summary = activeItem?.text || session?.summary || selectedItem?.summary || 'Import a title or open a discovery item to begin reading.';
  const queueLabel = playlistLength > 0 ? `${activeQueueIndex + 1}/${playlistLength}` : 'Idle';
  const hasSession = Boolean(session);

  if (layoutMode === 'phone') {
    return (
      <div className="vf-reader-dock vf-reader-dock--phone" data-testid="reader-sticky-dock">
        <div className="vf-reader-dock__mini-main">
          <button type="button" className="vf-reader-dock__nav" onClick={onGoHome} aria-label="Open Reader home">
            <Home size={16} />
          </button>
          <button type="button" className="vf-reader-dock__nav" onClick={onPrev} disabled={activeQueueIndex <= 0} aria-label="Previous reader item">
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className={`vf-reader-dock__transport ${isSpeechPlaying ? 'vf-reader-dock__transport--playing' : ''}${isSpeechBuffering ? ' vf-reader-dock__transport--buffering' : ''}`}
            onClick={onTransportToggle}
            disabled={!activeItem}
            aria-label={isSpeechPlaying ? 'Pause reader audio' : 'Play reader audio'}
          >
            {isSpeechPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button type="button" className="vf-reader-dock__nav" onClick={onNext} disabled={!playlistLength || activeQueueIndex >= playlistLength - 1} aria-label="Next reader item">
            <ChevronRight size={16} />
          </button>
          <div className="vf-reader-dock__mini-copy">
            <strong>{title}</strong>
            <span>{isSpeechBuffering ? 'Buffering audio' : `${queueLabel} | ${session?.warningActive ? `Unsaved cache ${warningCountdown}` : audioEngineStatus}`}</span>
          </div>
        </div>
        <div className="vf-reader-dock__mini-tools">
          <button type="button" className="vf-reader-dock__button" onClick={onOpenImport}>
            <UploadCloud size={13} />
            Import
          </button>
          <button type="button" className="vf-reader-dock__button" onClick={onOpenSettings}>
            <Settings2 size={13} />
            Settings
          </button>
          {hasSession ? (
            <button type="button" className="vf-reader-dock__button" onClick={onOpenTranslator} disabled={!session}>
              <Languages size={13} />
              Translator
            </button>
          ) : null}
          {hasSession ? (
            <button type="button" className="vf-reader-dock__button" onClick={onOpenDetected} disabled={!session}>
              <Sparkles size={13} />
              AI Text
            </button>
          ) : null}
          {hasSession && multiSpeakerEnabled ? (
            <button type="button" className="vf-reader-dock__button" onClick={onOpenCast} disabled={!session}>
              <Users size={13} />
              Cast
            </button>
          ) : null}
          <button type="button" className={`vf-reader-dock__button ${audioEngine === 'native_audio_dialog' ? 'vf-reader-dock__button--active' : ''}`} onClick={onToggleNativeAudio}>
            <Waves size={13} />
            Native {audioEngine === 'native_audio_dialog' ? 'On' : 'Off'}
          </button>
          {hasSession ? (
            <button type="button" className="vf-reader-dock__button" onClick={onSavepoint} disabled={!session}>
              <Save size={13} />
              Save
            </button>
          ) : null}
          <button type="button" className="vf-reader-dock__button" onClick={onOpenTools} aria-label="Open Reader tools">
            <Settings2 size={13} />
            Tools
          </button>
        </div>
        <div className="vf-reader-dock__progress">
          <div className="vf-reader-dock__progress-fill" style={{ width: `${speechProgressPct}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div className="vf-reader-dock" data-testid="reader-sticky-dock">
      <div className="vf-reader-dock__main">
        <div className="vf-reader-dock__transport-cluster">
          <button type="button" className="vf-reader-dock__nav" onClick={onGoHome}>
            <Home size={16} />
          </button>

          <button
            type="button"
            className={`vf-reader-dock__transport ${isSpeechPlaying ? 'vf-reader-dock__transport--playing' : ''}${isSpeechBuffering ? ' vf-reader-dock__transport--buffering' : ''}`}
            onClick={onTransportToggle}
            disabled={!activeItem}
            aria-label={isSpeechPlaying ? 'Pause reader audio' : 'Play reader audio'}
          >
            {isSpeechPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>

          <button type="button" className="vf-reader-dock__nav" onClick={onPrev} disabled={activeQueueIndex <= 0}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="vf-reader-dock__nav" onClick={onNext} disabled={!playlistLength || activeQueueIndex >= playlistLength - 1}>
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="vf-reader-dock__copy">
          <div className="vf-reader-dock__eyebrow">
            <Volume2 size={13} />
            Reader Dock
          </div>
          <strong>{title}</strong>
          <p>{summary}</p>
          <div className="vf-reader-dock__progress">
            <div className="vf-reader-dock__progress-fill" style={{ width: `${speechProgressPct}%` }} />
          </div>
          <div className="vf-reader-dock__meta">
            <span>{queueLabel}</span>
            <span>{billingLabel}</span>
            {session?.warningActive ? <span>Unsaved cache expires in {warningCountdown}</span> : <span>Status: {audioEngineStatus}</span>}
          </div>
        </div>
      </div>

      <div className="vf-reader-dock__controls">
        <button type="button" className="vf-reader-dock__button" onClick={onOpenImport}>
          <UploadCloud size={14} />
          Import
        </button>

        <label className="vf-reader-dock__select">
          <span>Single voice</span>
          <select value={narratorVoiceId} onChange={(event) => onNarratorVoiceChange(event.target.value)}>
            {voiceOptions.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.name}
              </option>
            ))}
          </select>
        </label>

        <button type="button" className={`vf-reader-dock__button ${multiSpeakerEnabled ? 'vf-reader-dock__button--active' : ''}`} onClick={onToggleMultiSpeaker}>
          <Users size={14} />
          Multi Speaker {multiSpeakerEnabled ? 'On' : 'Off'}
        </button>

        {hasSession && multiSpeakerEnabled ? (
          <button type="button" className="vf-reader-dock__button" onClick={onOpenCast} disabled={!session}>
            <Users size={14} />
            Cast & Crew
          </button>
        ) : null}

        {hasSession ? (
          <button type="button" className="vf-reader-dock__button" onClick={onOpenTranslator} disabled={!session}>
            <Languages size={14} />
            Translator
          </button>
        ) : null}

        {hasSession ? (
          <button type="button" className="vf-reader-dock__button" onClick={onOpenDetected} disabled={!session}>
            <Sparkles size={14} />
            AI Text
          </button>
        ) : null}

        <button type="button" className="vf-reader-dock__button" onClick={onOpenSettings}>
          <Settings2 size={14} />
          Settings
        </button>

        <button type="button" className={`vf-reader-dock__button ${audioEngine === 'native_audio_dialog' ? 'vf-reader-dock__button--active' : ''}`} onClick={onToggleNativeAudio}>
          <Waves size={14} />
          Native {audioEngine === 'native_audio_dialog' ? 'On' : 'Off'}
        </button>

        {hasSession ? (
          <button type="button" className="vf-reader-dock__button" onClick={onSavepoint} disabled={!session}>
            <Save size={14} />
            Save
          </button>
        ) : null}

        {hasSession ? (
          <button type="button" className="vf-reader-dock__button vf-reader-dock__button--danger" onClick={onClose} disabled={!session}>
            Close
          </button>
        ) : null}
      </div>
    </div>
  );
};
