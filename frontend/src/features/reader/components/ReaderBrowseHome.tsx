import React, { useMemo } from 'react';
import { Compass, Import, PlayCircle, Search, Sparkles } from 'lucide-react';
import type { ReaderCatalogItem, ReaderLibrary, ReaderSession } from '../../../../types';
import type { ReaderSurfaceFilter } from '../model/library';

interface ReaderBrowseHomeProps {
  library: ReaderLibrary | null;
  filteredItems: ReaderCatalogItem[];
  selectedItem: ReaderCatalogItem | null;
  selectedItemId: string;
  resumeSession: ReaderSession | null;
  resumeItem: ReaderCatalogItem | null;
  surface: ReaderSurfaceFilter;
  regionId: string;
  searchQuery: string;
  resultsCountLabel: string;
  isLoading: boolean;
  onSelectSurface: (surface: ReaderSurfaceFilter) => void;
  onSelectRegion: (regionId: string) => void;
  onSetSearchQuery: (value: string) => void;
  onSelectItem: (itemId: string) => void;
  onOpenItem: (itemId: string) => void;
  onResumeSession: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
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

const buildShelf = (source: ReaderCatalogItem[], surface: ReaderSurfaceFilter): ReaderCatalogItem[] =>
  source.filter((item) => {
    if (surface === 'all') return true;
    if (surface === 'uploads') return item.surface === 'uploads';
    return item.surface === surface;
  });

const renderCardCover = (item: ReaderCatalogItem, resolveMediaUrl: (url: string | undefined) => string): React.ReactNode => {
  const coverUrl = resolveMediaUrl(item.coverUrl);
  if (coverUrl) {
    return <img src={coverUrl} alt={item.title} className="vf-reader-home__card-cover-image" />;
  }
  return (
    <div className="vf-reader-home__card-cover-fallback">
      <span>{item.title}</span>
    </div>
  );
};

const ShelfSection: React.FC<{
  title: string;
  eyebrow: string;
  items: ReaderCatalogItem[];
  selectedItemId: string;
  onSelectItem: (itemId: string) => void;
  onOpenItem: (itemId: string) => void;
  resolveMediaUrl: (url: string | undefined) => string;
  formatCompactStat: (item: ReaderCatalogItem | null) => string;
  formatProgressLabel: (item: ReaderCatalogItem | null) => string;
}> = ({
  title,
  eyebrow,
  items,
  selectedItemId,
  onSelectItem,
  onOpenItem,
  resolveMediaUrl,
  formatCompactStat,
  formatProgressLabel,
}) => (
  <section className="vf-reader-home__shelf">
    <div className="vf-reader-home__shelf-head">
      <div>
        <span>{eyebrow}</span>
        <h3>{title}</h3>
      </div>
      <div className="vf-reader-home__shelf-count">{items.length} titles</div>
    </div>
    {items.length === 0 ? (
      <div className="vf-reader-home__empty-card">No surfaced titles yet for this section.</div>
    ) : (
      <div className="vf-reader-home__card-grid">
        {items.map((item) => (
          <article
            key={item.id}
            className={`vf-reader-home__card ${selectedItemId === item.id ? 'vf-reader-home__card--selected' : ''}`}
            onMouseEnter={() => onSelectItem(item.id)}
          >
            <button type="button" className="vf-reader-home__card-cover" onClick={() => onOpenItem(item.id)}>
              {renderCardCover(item, resolveMediaUrl)}
            </button>
            <div className="vf-reader-home__card-body">
              <div className="vf-reader-home__card-tags">
                <span>{item.surface === 'uploads' ? 'import' : 'legal discovery'}</span>
                <span>{item.provider}</span>
              </div>
              <h4>{item.title}</h4>
              <p>{item.author}</p>
              <div className="vf-reader-home__card-meta">
                <span>{formatCompactStat(item)}</span>
                <span>{formatProgressLabel(item)}</span>
              </div>
              <button type="button" className="vf-reader-home__card-action" onClick={() => onOpenItem(item.id)}>
                Open In {item.contentKind === 'comic' ? 'Manga Player' : 'Book Player'}
              </button>
            </div>
          </article>
        ))}
      </div>
    )}
  </section>
);

export const ReaderBrowseHome: React.FC<ReaderBrowseHomeProps> = ({
  library,
  filteredItems,
  selectedItem,
  selectedItemId,
  resumeSession,
  resumeItem,
  surface,
  regionId,
  searchQuery,
  resultsCountLabel,
  isLoading,
  onSelectSurface,
  onSelectRegion,
  onSetSearchQuery,
  onSelectItem,
  onOpenItem,
  onResumeSession,
  onOpenImport,
  onOpenSettings,
  resolveMediaUrl,
  formatCompactStat,
  formatProgressLabel,
}) => {
  const continueReading = useMemo(() => buildShelf(library?.shelves.continueReading || [], surface), [library?.shelves.continueReading, surface]);
  const discoveryRail = useMemo(() => buildShelf(library?.shelves.trending || [], surface), [library?.shelves.trending, surface]);
  const recentImports = useMemo(() => buildShelf(library?.shelves.recentlyImported || [], surface), [library?.shelves.recentlyImported, surface]);
  const newArrivals = useMemo(() => buildShelf(library?.shelves.newArrivals || [], surface), [library?.shelves.newArrivals, surface]);
  const featuredItem = selectedItem || continueReading[0] || recentImports[0] || discoveryRail[0] || newArrivals[0] || null;
  const selectedSummary = featuredItem?.summary || featuredItem?.excerpt || 'Open a title to jump straight into the correct player.';
  const latestImport = recentImports[0] || null;

  return (
    <div className="vf-reader-home" data-testid="reader-browse-home">
      <section className="vf-reader-home__topbar">
        <label className="vf-reader-home__search">
          <Search size={16} />
          <input value={searchQuery} onChange={(event) => onSetSearchQuery(event.target.value)} placeholder="search" aria-label="Search reader titles" />
        </label>

        <div className="vf-reader-home__regions">
          <select value={regionId} onChange={(event) => onSelectRegion(event.target.value)}>
            {(library?.regions || []).map((region) => (
              <option key={region.id} value={region.id}>
                {region.label}
              </option>
            ))}
          </select>
          <button type="button" className="vf-reader-home__ghost" onClick={onOpenSettings}>
            filter
          </button>
        </div>
      </section>

      <section className="vf-reader-home__hero">
        <div className="vf-reader-home__hero-copy">
          <div className="vf-reader-home__eyebrow">
            <Compass size={14} />
            Reader Home
          </div>
          <h2>Resume first, import fast, and keep discovery below the fold until you need it.</h2>
          <p>
            {resultsCountLabel}. Continue active sessions, reopen your latest imports, or jump into discovery only after your production work is in motion.
          </p>
          <div className="vf-reader-home__surface-strip">
            {SURFACE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`vf-reader-home__chip ${surface === option.id ? 'vf-reader-home__chip--active' : ''}`}
                onClick={() => onSelectSurface(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="vf-reader-home__hero-side">
          {resumeSession && resumeItem ? (
            <button type="button" className="vf-reader-home__resume-card" onClick={onResumeSession} aria-label="Continue Reading">
              <Sparkles size={18} />
              <div>
                <strong>Continue reading</strong>
                <p>{resumeItem.title} • {formatProgressLabel(resumeItem)}</p>
              </div>
            </button>
          ) : null}

          {latestImport ? (
            <button type="button" className="vf-reader-home__focus-card" onClick={() => onOpenItem(latestImport.id)}>
              <span>Latest import</span>
              <strong>{latestImport.title}</strong>
              <p>{latestImport.summary || latestImport.excerpt || 'Jump back into your most recent imported title.'}</p>
              <div className="vf-reader-home__focus-meta">
                <span>{formatCompactStat(latestImport)}</span>
                <span>{formatProgressLabel(latestImport)}</span>
              </div>
            </button>
          ) : null}

          <button type="button" className="vf-reader-home__import-card" onClick={onOpenImport}>
            <Import size={18} />
            <div>
              <strong>Import to player</strong>
              <p>Upload a book, novel, manga, or comic and open it directly in the matching Reader player.</p>
            </div>
          </button>

          <div className="vf-reader-home__focus-card">
            <span>Selected</span>
            <strong>{featuredItem?.title || 'Choose a title'}</strong>
            <p>{selectedSummary}</p>
            <div className="vf-reader-home__focus-meta">
              <span>{featuredItem ? formatCompactStat(featuredItem) : 'No title selected'}</span>
              <span>{featuredItem ? featuredItem.license : 'Imports and legal discovery only'}</span>
            </div>
            {featuredItem ? (
              <button type="button" className="vf-reader-home__primary" onClick={() => onOpenItem(featuredItem.id)}>
                <PlayCircle size={16} />
                Open Now
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <div className="vf-reader-home__shelves">
        <ShelfSection
          title="Continue Reading"
          eyebrow="Creator Queue"
          items={continueReading}
          selectedItemId={selectedItemId}
          onSelectItem={onSelectItem}
          onOpenItem={onOpenItem}
          resolveMediaUrl={resolveMediaUrl}
          formatCompactStat={formatCompactStat}
          formatProgressLabel={formatProgressLabel}
        />
        <ShelfSection
          title="Recent Imports"
          eyebrow="Your Library"
          items={recentImports}
          selectedItemId={selectedItemId}
          onSelectItem={onSelectItem}
          onOpenItem={onOpenItem}
          resolveMediaUrl={resolveMediaUrl}
          formatCompactStat={formatCompactStat}
          formatProgressLabel={formatProgressLabel}
        />
        <ShelfSection
          title="Top Trending"
          eyebrow="Discovery Rail"
          items={discoveryRail}
          selectedItemId={selectedItemId}
          onSelectItem={onSelectItem}
          onOpenItem={onOpenItem}
          resolveMediaUrl={resolveMediaUrl}
          formatCompactStat={formatCompactStat}
          formatProgressLabel={formatProgressLabel}
        />
        <ShelfSection
          title="New Arrivals"
          eyebrow="Discovery Rail"
          items={newArrivals}
          selectedItemId={selectedItemId}
          onSelectItem={onSelectItem}
          onOpenItem={onOpenItem}
          resolveMediaUrl={resolveMediaUrl}
          formatCompactStat={formatCompactStat}
          formatProgressLabel={formatProgressLabel}
        />
      </div>

      {isLoading ? <div className="vf-reader-home__loading">Loading Reader library...</div> : null}
      {filteredItems.length === 0 && !isLoading ? (
        <div className="vf-reader-home__loading">No titles match the current search or surface filter.</div>
      ) : null}
    </div>
  );
};
