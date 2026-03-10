import React, { useMemo } from 'react';
import { LayoutGrid, List, Search, Sparkles } from 'lucide-react';
import type { ReaderCatalogItem, ReaderLibrary, ReaderSession } from '../../../../types';
import type { ReaderPrimaryAction, ReaderSurfaceFilter } from '../model/library';
import type { ReaderViewMode } from './readerTypes';

interface ReaderBrowseHomeProps {
  library: ReaderLibrary | null;
  filteredItems: ReaderCatalogItem[];
  selectedItem: ReaderCatalogItem | null;
  resumeSession: ReaderSession | null;
  resumeItem: ReaderCatalogItem | null;
  surface: ReaderSurfaceFilter;
  regionId: string;
  searchQuery: string;
  resultsCountLabel: string;
  viewMode: ReaderViewMode;
  isLoading: boolean;
  currentPrimaryAction: ReaderPrimaryAction | null;
  onSelectSurface: (surface: ReaderSurfaceFilter) => void;
  onSelectRegion: (regionId: string) => void;
  onSetSearchQuery: (value: string) => void;
  onSelectItem: (itemId: string) => void;
  onPrimaryAction: () => void;
  onResumeSession: () => void;
  onOpenTools: () => void;
  onOpenAudit: () => void;
  onSetViewMode: (mode: ReaderViewMode) => void;
  resolveMediaUrl: (url: string | undefined) => string;
  formatCompactStat: (item: ReaderCatalogItem | null) => string;
  formatProgressLabel: (item: ReaderCatalogItem | null) => string;
}

const SURFACE_OPTIONS: Array<{ id: ReaderSurfaceFilter; label: string }> = [
  { id: 'all', label: 'novels' },
  { id: 'books', label: 'books' },
  { id: 'comics', label: 'manga/comics' },
  { id: 'uploads', label: 'imports' },
];

const splitPreviewLines = (value: string): string[] =>
  String(value || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 9);

const resolveCoverUrl = (item: ReaderCatalogItem | null, resolveMediaUrl: (url: string | undefined) => string): string =>
  item ? resolveMediaUrl(item.coverUrl) : '';

export const ReaderBrowseHome: React.FC<ReaderBrowseHomeProps> = ({
  library,
  filteredItems,
  selectedItem,
  resumeSession,
  resumeItem,
  surface,
  regionId,
  searchQuery,
  resultsCountLabel,
  viewMode,
  isLoading,
  currentPrimaryAction,
  onSelectSurface,
  onSelectRegion,
  onSetSearchQuery,
  onSelectItem,
  onPrimaryAction,
  onResumeSession,
  onOpenTools,
  onOpenAudit,
  onSetViewMode,
  resolveMediaUrl,
  formatCompactStat,
  formatProgressLabel,
}) => {
  const trending = library?.shelves.trending || [];
  const popular = library?.shelves.continueReading || [];
  const updates = library?.shelves.newArrivals || [];
  const featured = resumeItem || selectedItem || trending[0] || filteredItems[0] || null;
  const featuredBook =
    (featured && featured.contentKind === 'book' ? featured : null) ||
    filteredItems.find((item) => item.contentKind === 'book') ||
    library?.items.find((item) => item.contentKind === 'book') ||
    null;
  const featuredComic =
    (featured && featured.contentKind === 'comic' ? featured : null) ||
    filteredItems.find((item) => item.contentKind === 'comic') ||
    library?.items.find((item) => item.contentKind === 'comic') ||
    null;

  const bookPreviewLines = useMemo(() => {
    if (resumeSession?.contentKind === 'book' && resumeSession.windows.length > 0) {
      return resumeSession.windows
        .map((item) => String(item.displayText || item.translatedText || item.sourceText || item.text || '').trim())
        .filter(Boolean)
        .slice(0, 10);
    }
    return splitPreviewLines(
      String(featuredBook?.sampleText || featuredBook?.summary || featuredBook?.excerpt || 'Select a novel or book to preview the reading stage.')
    );
  }, [featuredBook?.excerpt, featuredBook?.sampleText, featuredBook?.summary, resumeSession]);

  const comicCover = resolveCoverUrl(featuredComic, resolveMediaUrl);
  const comicPreview = splitPreviewLines(
    String(featuredComic?.summary || featuredComic?.excerpt || 'Import manga/comic panels to preview panel-by-panel playback and emotion pacing.')
  );

  const topTrendingRows = trending.slice(0, 5);
  const popularRows = popular.slice(0, 5);
  const updateRows = updates.slice(0, 5);
  const canResume = Boolean(resumeSession && resumeItem);

  return (
    <div className="vf-reader__wire-home" data-testid="reader-browse-home">
      <section className="vf-reader__wire-topbar">
        <label className="vf-reader__wire-search">
          <Search size={15} />
          <input
            value={searchQuery}
            onChange={(event) => onSetSearchQuery(event.target.value)}
            placeholder="search"
            aria-label="Search reader titles"
          />
        </label>

        <div className="vf-reader__wire-surfaces">
          {SURFACE_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`vf-reader__wire-chip ${surface === option.id ? 'vf-reader__wire-chip--active' : ''}`}
              onClick={() => onSelectSurface(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="vf-reader__wire-filters">
          <button
            type="button"
            className={`vf-reader__wire-filter ${viewMode === 'grid' ? 'vf-reader__wire-filter--active' : ''}`}
            onClick={() => onSetViewMode('grid')}
            aria-label="Grid view"
          >
            <LayoutGrid size={14} />
          </button>
          <button
            type="button"
            className={`vf-reader__wire-filter ${viewMode === 'list' ? 'vf-reader__wire-filter--active' : ''}`}
            onClick={() => onSetViewMode('list')}
            aria-label="List view"
          >
            <List size={14} />
          </button>
        </div>
      </section>

      <section className="vf-reader__wire-grid">
        <aside className="vf-reader__wire-left">
          <div className="vf-reader__wire-region-row">
            {(library?.regions || []).map((region) => (
              <button
                key={region.id}
                type="button"
                className={`vf-reader__wire-region ${region.id === regionId ? 'vf-reader__wire-region--active' : ''}`}
                onClick={() => onSelectRegion(region.id)}
              >
                {region.label}
              </button>
            ))}
          </div>

          <div className="vf-reader__wire-rail">
            <strong>top trending</strong>
            {topTrendingRows.length === 0 && <p>No surfaced titles yet.</p>}
            {topTrendingRows.map((item) => (
              <button key={`trend-${item.id}`} type="button" onClick={() => onSelectItem(item.id)}>
                {item.title}
              </button>
            ))}
          </div>

          <div className="vf-reader__wire-rail">
            <strong>populars</strong>
            {popularRows.length === 0 && <p>No continue-reading items yet.</p>}
            {popularRows.map((item) => (
              <button key={`popular-${item.id}`} type="button" onClick={() => onSelectItem(item.id)}>
                {item.title}
              </button>
            ))}
          </div>

          <div className="vf-reader__wire-rail">
            <strong>new updates</strong>
            {updateRows.length === 0 && <p>Nothing new yet.</p>}
            {updateRows.map((item) => (
              <button key={`update-${item.id}`} type="button" onClick={() => onSelectItem(item.id)}>
                {item.title}
              </button>
            ))}
          </div>

          <div className="vf-reader__wire-import">
            <strong>import</strong>
            <p>Upload `.txt .md .docx .pdf .epub .cbz .zip .png .jpg .jpeg .webp` and open directly in player.</p>
            <button type="button" className="vf-reader__btn vf-reader__btn--secondary" onClick={onOpenTools}>
              Open Import Tools
            </button>
          </div>

          <div className="vf-reader__wire-actions">
            <button
              type="button"
              className="vf-reader__btn vf-reader__btn--primary"
              onClick={canResume ? onResumeSession : onPrimaryAction}
              disabled={!canResume && Boolean(currentPrimaryAction?.disabled)}
            >
              {canResume ? 'Resume' : currentPrimaryAction?.label || 'Play / Push'}
            </button>
            <button type="button" className="vf-reader__btn vf-reader__btn--secondary" onClick={onOpenAudit}>
              AI Detected Text
            </button>
          </div>
        </aside>

        <section className="vf-reader__wire-book">
          <header>
            <strong>novel/book player</strong>
            <span>{featuredBook?.title || 'No book selected'}</span>
          </header>
          <div className="vf-reader__wire-scroll">
            {bookPreviewLines.length === 0 && <p>Pick a title to preview highlighted reading text.</p>}
            {bookPreviewLines.map((line, index) => (
              <p key={`book-line-${index}`} className={index === 0 ? 'vf-reader__wire-line--active' : ''}>
                {line}
              </p>
            ))}
          </div>
          <footer>
            <span>{featuredBook ? formatCompactStat(featuredBook) : resultsCountLabel}</span>
            <span>{featuredBook ? formatProgressLabel(featuredBook) : ''}</span>
          </footer>
        </section>

        <section className="vf-reader__wire-comic">
          <header>
            <strong>manga/comic</strong>
            <span>{featuredComic?.title || 'No comic selected'}</span>
          </header>
          <div className="vf-reader__wire-comic-stage">
            {comicCover ? (
              <img src={comicCover} alt={featuredComic?.title || 'Comic cover'} />
            ) : (
              <div className="vf-reader__wire-comic-placeholder">
                <Sparkles size={20} />
                <span>Import comic panels to preview.</span>
              </div>
            )}
            {comicPreview.length > 0 && (
              <div className="vf-reader__wire-comic-caption">
                <p className="vf-reader__wire-line--active">{comicPreview[0]}</p>
                {comicPreview[1] ? <p>{comicPreview[1]}</p> : null}
              </div>
            )}
          </div>
        </section>
      </section>

      {isLoading && (
        <div className="vf-reader__wire-loading">Loading library data...</div>
      )}
    </div>
  );
};

