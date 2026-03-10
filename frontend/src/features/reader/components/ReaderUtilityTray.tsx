import React from 'react';
import { Languages, Settings2, UploadCloud, Wand2, Users, X } from 'lucide-react';
import { LANGUAGES, VOICES } from '../../../../constants';
import type { ReaderCatalogRegion, ReaderSession, WorkspaceLayoutMode } from '../../../../types';
import type {
  ReaderAutoAdvanceProfile,
  ReaderAudioEngine,
  ReaderUtilityPanel,
  UploadContentType,
} from './readerTypes';

interface ReaderUtilityTrayProps {
  layoutMode: WorkspaceLayoutMode;
  panel: ReaderUtilityPanel | null;
  session: ReaderSession | null;
  isOpen: boolean;
  legalAckAccepted: boolean;
  regions: ReaderCatalogRegion[];
  regionId: string;
  uploadTitle: string;
  uploadContentType: UploadContentType;
  uploadOwnershipBasis: string;
  selectedFiles: File[];
  targetLanguageDraft: string;
  pageViewModeDraft: 'original' | 'translated';
  ttsLanguageModeDraft: 'auto' | 'source' | 'target';
  audioEngineDraft: ReaderAudioEngine;
  audioEngineStatusLabel: string;
  readingModeDraft: string;
  autoAdvanceDraft: ReaderAutoAdvanceProfile;
  narratorVoiceId: string;
  multiSpeakerEnabled: boolean;
  castDraft: Record<string, string>;
  castSpeakers: string[];
  activeDetectedUnitId: string;
  editedDetectedText: string;
  activeDetectedText: string;
  hasEditedTextDirty: boolean;
  isSaving: boolean;
  isUploading: boolean;
  isAutoAssigningCast: boolean;
  onClose: () => void;
  onSelectPanel: (panel: ReaderUtilityPanel) => void;
  onSavepoint: () => void;
  onCloseSession: () => void;
  onSetRegionId: (value: string) => void;
  onSetUploadTitle: (value: string) => void;
  onSetUploadContentType: (value: UploadContentType) => void;
  onSetUploadOwnershipBasis: (value: string) => void;
  onFileSelection: (files: File[]) => void;
  onUpload: () => void;
  onSetTargetLanguageDraft: (value: string) => void;
  onSetPageViewModeDraft: (value: 'original' | 'translated') => void;
  onSetTtsLanguageModeDraft: (value: 'auto' | 'source' | 'target') => void;
  onSetAudioEngineDraft: (value: ReaderAudioEngine) => void;
  onSetReadingModeDraft: (value: string) => void;
  onSetAutoAdvanceDraft: (value: ReaderAutoAdvanceProfile) => void;
  onSetNarratorVoiceId: (value: string) => void;
  onSetMultiSpeakerEnabled: (value: boolean) => void;
  onCastDraftChange: (next: Record<string, string>) => void;
  onAutoAssignCast: () => void;
  onEditedDetectedTextChange: (value: string) => void;
  onApplyDetectedTextOverride: () => void;
  onResetDetectedTextOverride: () => void;
}

const AUTO_ADVANCE_OPTIONS: Array<{ value: ReaderAutoAdvanceProfile; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'audio_sync', label: 'Audio Sync' },
  { value: 'slow', label: 'Slow' },
  { value: 'medium', label: 'Medium' },
  { value: 'fast', label: 'Fast' },
];

const PANEL_LABELS: Record<ReaderUtilityPanel, string> = {
  import: 'Import',
  settings: 'Settings',
  translator: 'Translator',
  detected: 'AI Text',
  cast: 'Cast',
};

const renderHeader = (panel: ReaderUtilityPanel | null): { title: string; description: string; icon: React.ReactNode } => {
  if (panel === 'import') {
    return {
      title: 'Import To Reader',
      description: 'Bring your own novels, books, manga, or comics straight into the correct player.',
      icon: <UploadCloud size={16} />,
    };
  }
  if (panel === 'translator') {
    return {
      title: 'Translator',
      description: 'Control source/target language, page view, and speech language routing.',
      icon: <Languages size={16} />,
    };
  }
  if (panel === 'detected') {
    return {
      title: 'AI Detected Text',
      description: 'Edit the current detected text without modifying the original upload.',
      icon: <Wand2 size={16} />,
    };
  }
  if (panel === 'cast') {
    return {
      title: 'Cast & Crew',
      description: 'Assign narrator and dialogue voices for multi-speaker playback.',
      icon: <Users size={16} />,
    };
  }
  return {
    title: 'Reader Settings',
    description: 'Tune playback, engine choice, region, and pacing for the current session.',
    icon: <Settings2 size={16} />,
  };
};

export const ReaderUtilityTray: React.FC<ReaderUtilityTrayProps> = ({
  layoutMode,
  panel,
  session,
  isOpen,
  legalAckAccepted,
  regions,
  regionId,
  uploadTitle,
  uploadContentType,
  uploadOwnershipBasis,
  selectedFiles,
  targetLanguageDraft,
  pageViewModeDraft,
  ttsLanguageModeDraft,
  audioEngineDraft,
  audioEngineStatusLabel,
  readingModeDraft,
  autoAdvanceDraft,
  narratorVoiceId,
  multiSpeakerEnabled,
  castDraft,
  castSpeakers,
  activeDetectedUnitId,
  editedDetectedText,
  activeDetectedText,
  hasEditedTextDirty,
  isSaving,
  isUploading,
  isAutoAssigningCast,
  onClose,
  onSelectPanel,
  onSavepoint,
  onCloseSession,
  onSetRegionId,
  onSetUploadTitle,
  onSetUploadContentType,
  onSetUploadOwnershipBasis,
  onFileSelection,
  onUpload,
  onSetTargetLanguageDraft,
  onSetPageViewModeDraft,
  onSetTtsLanguageModeDraft,
  onSetAudioEngineDraft,
  onSetReadingModeDraft,
  onSetAutoAdvanceDraft,
  onSetNarratorVoiceId,
  onSetMultiSpeakerEnabled,
  onCastDraftChange,
  onAutoAssignCast,
  onEditedDetectedTextChange,
  onApplyDetectedTextOverride,
  onResetDetectedTextOverride,
}) => {
  if (!panel || !isOpen) return null;

  const header = renderHeader(panel);
  const showSessionOnlyMessage = panel !== 'import' && !session;
  const availablePanels: ReaderUtilityPanel[] = session
    ? ['import', 'settings', 'translator', 'detected', 'cast']
    : ['import', 'settings'];

  return (
    <div className={`vf-reader-tray-shell vf-reader-tray-shell--${layoutMode}`} data-testid="reader-utility-shell">
      {layoutMode !== 'desktop' ? <button type="button" className="vf-reader-tray__scrim" onClick={onClose} aria-label="Close reader tools overlay" /> : null}
      <section className={`vf-reader-tray vf-reader-tray--${layoutMode}`} data-testid="reader-utility-tray">
        <div className="vf-reader-tray__header">
          <div>
            <div className="vf-reader-tray__eyebrow">
              {header.icon}
              Reader Utility
            </div>
            <h3>{header.title}</h3>
            <p>{header.description}</p>
          </div>
          <button type="button" className="vf-reader-tray__close" onClick={onClose} aria-label="Close reader utility tray">
            <X size={16} />
          </button>
        </div>

        <div className="vf-reader-tray__panel-strip" role="tablist" aria-label="Reader tools">
          {availablePanels.map((panelId) => (
            <button
              key={panelId}
              type="button"
              role="tab"
              aria-selected={panelId === panel}
              className={`vf-reader-tray__panel-tab ${panelId === panel ? 'vf-reader-tray__panel-tab--active' : ''}`}
              onClick={() => onSelectPanel(panelId)}
            >
              {PANEL_LABELS[panelId]}
            </button>
          ))}
        </div>

        {showSessionOnlyMessage ? (
          <div className="vf-reader-tray__empty">
            Open or resume a Reader session to use this panel.
          </div>
        ) : null}

        {panel === 'import' ? (
          <div className="vf-reader-tray__body">
            <div className="vf-reader-tray__grid">
              <label className="vf-reader-tray__field vf-reader-tray__field--wide">
                <span>Display Title</span>
                <input
                  value={uploadTitle}
                  onChange={(event) => onSetUploadTitle(event.target.value)}
                  placeholder="Optional display title"
                />
              </label>

              <label className="vf-reader-tray__field">
                <span>Content Type</span>
                <select value={uploadContentType} onChange={(event) => onSetUploadContentType(event.target.value as UploadContentType)}>
                  <option value="auto">Auto detect</option>
                  <option value="book">Book / novel</option>
                  <option value="comic">Comic / manga</option>
                </select>
              </label>

              <label className="vf-reader-tray__field">
                <span>Rights Basis</span>
                <select value={uploadOwnershipBasis} onChange={(event) => onSetUploadOwnershipBasis(event.target.value)}>
                  <option value="own_work">I created this</option>
                  <option value="licensed_permission">I have permission</option>
                  <option value="open_source_open_license">It is openly licensed</option>
                </select>
              </label>
            </div>

            <label className="vf-reader-tray__dropzone">
              <input
                type="file"
                multiple
                accept=".txt,.md,.docx,.pdf,.epub,.cbz,.zip,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(event) => onFileSelection(Array.from(event.target.files || []))}
              />
              <UploadCloud size={18} />
              <div>
                <strong>{selectedFiles.length > 0 ? `${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose files to import'}</strong>
                <p>TXT, MD, DOCX, PDF, EPUB, CBZ, ZIP, PNG, JPG, JPEG, WEBP.</p>
              </div>
            </label>

            <div className="vf-reader-tray__actions">
              <button type="button" className="vf-reader-tray__button vf-reader-tray__button--primary" onClick={onUpload} disabled={!legalAckAccepted || isUploading}>
                {isUploading ? 'Importing...' : 'Import and Open'}
              </button>
              {!legalAckAccepted ? <span className="vf-reader-tray__hint">Accept the Reader rights notice once before importing.</span> : null}
            </div>
          </div>
        ) : null}

        {panel === 'settings' && session ? (
          <div className="vf-reader-tray__body">
            <div className="vf-reader-tray__grid">
            <label className="vf-reader-tray__field">
              <span>Region</span>
              <select value={regionId} onChange={(event) => onSetRegionId(event.target.value)}>
                {regions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="vf-reader-tray__field">
              <span>Audio Engine</span>
              <select value={audioEngineDraft} onChange={(event) => onSetAudioEngineDraft(event.target.value as ReaderAudioEngine)}>
                <option value="native_audio_dialog">Native Audio Dialog (Default)</option>
                <option value="tts_hd">TTS HD (Fallback)</option>
              </select>
              <small>Status: {audioEngineStatusLabel}</small>
            </label>

            <label className="vf-reader-tray__field">
              <span>Narrator Voice</span>
              <select value={narratorVoiceId} onChange={(event) => onSetNarratorVoiceId(event.target.value)}>
                {VOICES.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="vf-reader-tray__field">
              <span>Multi-Speaker</span>
              <select value={multiSpeakerEnabled ? 'multi' : 'single'} onChange={(event) => onSetMultiSpeakerEnabled(event.target.value === 'multi')}>
                <option value="single">Single Speaker</option>
                <option value="multi">Multi Speaker</option>
              </select>
            </label>

            {session.contentKind === 'comic' ? (
              <>
                <label className="vf-reader-tray__field">
                  <span>Reading Mode</span>
                  <select value={readingModeDraft} onChange={(event) => onSetReadingModeDraft(event.target.value)}>
                    <option value="vertical_strip">Vertical Strip</option>
                    <option value="rtl_paged">Right To Left</option>
                    <option value="ltr_paged">Left To Right</option>
                  </select>
                </label>

                <label className="vf-reader-tray__field">
                  <span>Auto Advance</span>
                  <select value={autoAdvanceDraft} onChange={(event) => onSetAutoAdvanceDraft(event.target.value as ReaderAutoAdvanceProfile)}>
                    {AUTO_ADVANCE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : null}
            </div>

            <div className="vf-reader-tray__actions">
              <button type="button" className="vf-reader-tray__button vf-reader-tray__button--primary" onClick={onSavepoint} disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Save Reader Settings'}
              </button>
              <button type="button" className="vf-reader-tray__button vf-reader-tray__button--danger" onClick={onCloseSession}>
                Close Session
              </button>
            </div>
          </div>
        ) : null}

        {panel === 'translator' && session ? (
          <div className="vf-reader-tray__body">
          <div className="vf-reader-tray__grid">
            <label className="vf-reader-tray__field">
              <span>Target Language</span>
              <select value={targetLanguageDraft} onChange={(event) => onSetTargetLanguageDraft(event.target.value)}>
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="vf-reader-tray__field">
              <span>Page View</span>
              <select value={pageViewModeDraft} onChange={(event) => onSetPageViewModeDraft(event.target.value as 'original' | 'translated')}>
                <option value="original">Original</option>
                <option value="translated">Translated</option>
              </select>
            </label>

            <label className="vf-reader-tray__field">
              <span>Speech Language</span>
              <select value={ttsLanguageModeDraft} onChange={(event) => onSetTtsLanguageModeDraft(event.target.value as 'auto' | 'source' | 'target')}>
                <option value="auto">Auto</option>
                <option value="source">Source</option>
                <option value="target">Target</option>
              </select>
            </label>
          </div>

          <div className="vf-reader-tray__actions">
            <button type="button" className="vf-reader-tray__button vf-reader-tray__button--primary" onClick={onSavepoint} disabled={isSaving}>
              {isSaving ? 'Saving...' : 'Apply Translation State'}
            </button>
          </div>
        </div>
        ) : null}

        {panel === 'detected' && session ? (
          <div className="vf-reader-tray__body">
          <div className="vf-reader-tray__detected-meta">
            <strong>{activeDetectedUnitId || 'No active unit yet'}</strong>
            <span>{activeDetectedUnitId ? 'Session-only override' : 'Play a window or panel to edit detected text'}</span>
          </div>
          <textarea
            rows={8}
            value={editedDetectedText}
            onChange={(event) => onEditedDetectedTextChange(event.target.value)}
            placeholder={activeDetectedText || 'Detected text will appear here during playback.'}
            disabled={!activeDetectedUnitId}
          />
          <div className="vf-reader-tray__actions">
            <button
              type="button"
              className="vf-reader-tray__button vf-reader-tray__button--primary"
              onClick={onApplyDetectedTextOverride}
              disabled={!activeDetectedUnitId || !hasEditedTextDirty || isSaving}
            >
              Apply Session Edit
            </button>
            <button
              type="button"
              className="vf-reader-tray__button"
              onClick={onResetDetectedTextOverride}
              disabled={!activeDetectedUnitId || isSaving}
            >
              Reset Text
            </button>
          </div>
        </div>
        ) : null}

        {panel === 'cast' && session ? (
          <div className="vf-reader-tray__body">
          {!multiSpeakerEnabled ? (
            <div className="vf-reader-tray__empty">Enable Multi-Speaker mode to show cast mapping.</div>
          ) : (
            <>
              <div className="vf-reader-tray__actions vf-reader-tray__actions--between">
                <span className="vf-reader-tray__hint">Detected {castSpeakers.length} speaker{castSpeakers.length === 1 ? '' : 's'}.</span>
                <button
                  type="button"
                  className="vf-reader-tray__button"
                  onClick={onAutoAssignCast}
                  disabled={castSpeakers.length === 0 || isAutoAssigningCast}
                >
                  {isAutoAssigningCast ? 'Assigning...' : 'AI Auto Assign'}
                </button>
              </div>
              <div className="vf-reader-tray__grid">
                {castSpeakers.map((speaker) => (
                  <label key={speaker} className="vf-reader-tray__field">
                    <span>{speaker}</span>
                    <select
                      value={castDraft[speaker] || narratorVoiceId}
                      onChange={(event) => onCastDraftChange({ ...castDraft, [speaker]: event.target.value })}
                    >
                      {VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>
                          {voice.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="vf-reader-tray__actions">
                <button type="button" className="vf-reader-tray__button vf-reader-tray__button--primary" onClick={onSavepoint} disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Cast Mapping'}
                </button>
              </div>
            </>
          )}
        </div>
        ) : null}
      </section>
    </div>
  );
};
