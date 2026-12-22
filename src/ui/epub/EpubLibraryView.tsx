import React, { useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  CloudUpload,
  Download,
  ExternalLink,
  Eye,
  HelpCircle,
  Layers,
  MessageSquare,
  Pencil,
  Plus,
  Share2,
  Square,
  Trash2,
} from 'lucide-react';
import type { EpubEdition } from '@/core/types';
import { useApp } from '@/core/store/AppContext';
import { formatBytes, formatRelativeDate, sanitizeFilename } from '@/core/utils/ids';
import { AMAZON_SEND_TO_KINDLE_URL } from '@/platform/web/web-delivery';
import { buildZipArchive, type ZipInputEntry } from '@/core/epub/zip-writer';
import { EpubLibraryPreviewModal } from '@/ui/epub/EpubEinkPreview';

export const EpubLibraryView: React.FC = () => {
  const {
    editions,
    conversations,
    isAndroidNative,
    deliverEdition,
    getEditionBytes,
    renameEdition,
    deleteEdition,
    openConversation,
    openEpubCustomizer,
    openKoboExportModal,
    pushToast,
  } = useApp();

  const [filterConversationId, setFilterConversationId] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBookTitle, setEditBookTitle] = useState('');
  const [editEditionName, setEditEditionName] = useState('');
  const [showTransferGuide, setShowTransferGuide] = useState(false);

  // Interactive E-Ink Reader Preview Modal state
  const [previewState, setPreviewState] = useState<{
    edition: EpubEdition;
    bytes: Uint8Array;
  } | null>(null);

  // Batch Multi-EPUB ZIP Export Selection Mode
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchExporting, setBatchExporting] = useState(false);

  const visibleEditions = useMemo(() => {
    if (!filterConversationId) return editions;
    return editions.filter((e) => e.conversationId === filterConversationId);
  }, [editions, filterConversationId]);

  const editionCountsByConv = useMemo(() => {
    const map = new Map<string, number>();
    for (const ed of editions) {
      map.set(ed.conversationId, (map.get(ed.conversationId) ?? 0) + 1);
    }
    return map;
  }, [editions]);

  const handleOpenPreview = async (ed: EpubEdition) => {
    const bytes = await getEditionBytes(ed);
    if (!bytes) {
      pushToast({ kind: 'error', title: 'EPUB binary file not found in local storage.' });
      return;
    }
    setPreviewState({ edition: ed, bytes });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchExport = async () => {
    const chosen = visibleEditions.filter((e) => selectedIds.has(e.id));
    if (chosen.length === 0) return;

    setBatchExporting(true);
    try {
      if (isAndroidNative) {
        let saved = 0;
        for (const ed of chosen) {
          const res = await deliverEdition(ed.id, 'download');
          if (res.success) saved++;
        }
        pushToast({
          kind: 'success',
          title: `Saved ${saved} of ${chosen.length} EPUBs to device`,
          detail: 'All selected ebooks are ready for Kindle, Kobo, or USB transfer.',
        });
      } else {
        const entries: ZipInputEntry[] = [];
        const usedNames = new Set<string>();
        for (const ed of chosen) {
          const bytes = await getEditionBytes(ed);
          if (!bytes) continue;
          const base = sanitizeFilename(`${ed.bookTitle}-${ed.editionName}`);
          let fname = `${base}.epub`;
          let counter = 2;
          while (usedNames.has(fname)) {
            fname = `${base}-${counter++}.epub`;
          }
          usedNames.add(fname);
          entries.push({ path: fname, data: bytes, store: true });
        }
        if (entries.length === 0) {
          pushToast({ kind: 'warning', title: 'No EPUB files available to bundle.' });
          return;
        }
        const zipBytes = buildZipArchive(entries, false);
        const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `AI-to-EPUB-Bundle-${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);

        pushToast({
          kind: 'success',
          title: `Exported ${entries.length} EPUB${entries.length === 1 ? '' : 's'} as ZIP`,
          detail: 'Unzip to transfer straight to Kobo USB, Calibre, or Send to Kindle.',
        });
      }
      setSelectionMode(false);
      setSelectedIds(new Set());
    } finally {
      setBatchExporting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">EPUB Library</h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {editions.length} immutable EPUB 3 edition{editions.length === 1 ? '' : 's'} preserved
              independently of ongoing conversations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {filterConversationId && (
              <button
                type="button"
                onClick={() => setFilterConversationId('')}
                className="px-3 py-1.5 rounded-xl bg-indigo-600/12 text-indigo-700 dark:text-indigo-300 text-xs font-medium cursor-pointer"
              >
                Show All Editions
              </button>
            )}
            {visibleEditions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectionMode((v) => !v);
                  setSelectedIds(new Set());
                }}
                data-testid="library-select-mode-btn"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                  selectionMode
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{selectionMode ? 'Done Selecting' : 'Batch Export'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowTransferGuide((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-xs font-medium cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-indigo-500" />
              <span>Kindle &amp; Kobo Transfer Guide</span>
            </button>
          </div>
        </div>

        {/* Batch Multi-EPUB Export Bar */}
        {selectionMode && visibleEditions.length > 0 && (
          <div
            data-testid="library-bulk-bar"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[var(--surface-card)] border border-indigo-500/40 text-xs"
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === visibleEditions.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(visibleEditions.map((e) => e.id)));
                  }
                }}
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                {selectedIds.size === visibleEditions.length
                  ? 'Clear All'
                  : `Select All (${visibleEditions.length})`}
              </button>
              <span className="text-[var(--text-secondary)]">{selectedIds.size} selected</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchExporting}
                onClick={() => {
                  const orderedIds = visibleEditions
                    .filter((e) => selectedIds.has(e.id))
                    .map((e) => e.id);
                  openKoboExportModal(orderedIds);
                }}
                data-testid="library-batch-kobo-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>Export Selected to Kobo ({selectedIds.size})</span>
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchExporting}
                onClick={handleBatchExport}
                data-testid="library-batch-zip-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>
                  {batchExporting
                    ? 'Bundling...'
                    : isAndroidNative
                      ? `Save Selected to Device (${selectedIds.size})`
                      : `Download Selected as ZIP (${selectedIds.size})`}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Universal Kindle / Kobo / E-Reader Transfer Guide */}
        {showTransferGuide && (
          <div className="rounded-2xl bg-[var(--surface-card)] border border-indigo-500/30 p-4 text-xs space-y-2.5">
            <h2 className="font-semibold text-sm text-[var(--text-primary)]">
              Reading Your Universal EPUB on Kindle, Kobo, and Other E-Readers
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[var(--text-secondary)]">
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Amazon Kindle</div>
                <p>
                  {isAndroidNative
                    ? 'Tap "Send to Kindle" to hand the EPUB directly to the installed Kindle Android app, or use Android Share if prompted.'
                    : `Click "Send to Kindle" to download the EPUB and open Amazon's official ${AMAZON_SEND_TO_KINDLE_URL}, then upload the file to sync to your Kindle Paperwhite or Kindle app.`}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Kobo (Clara / Libra / Sage)</div>
                <p>
                  {isAndroidNative
                    ? 'Tap "Open with E-Reader" to open directly in the Kobo Android app, or "Save to Device" to transfer over USB / Google Drive / Dropbox / Calibre.'
                    : 'Click "Download EPUB" to save the portable EPUB 3 file, then transfer to your Kobo via USB drag-and-drop, Kobo Desktop, Calibre, or Kobo cloud import (Dropbox / Google Drive).'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Other EPUB Readers</div>
                <p>
                  Compatible with Thorium Reader, Apple Books, Google Play Books, ReadEra, PocketBook,
                  Moon+ Reader, Calibre, and any standards-compliant EPUB 3 reader.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Editions Grid */}
        {visibleEditions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-12 text-center space-y-2">
            <BookOpen className="w-8 h-8 mx-auto text-[var(--text-secondary)] opacity-60" />
            <div className="text-sm font-medium">No EPUB editions created yet</div>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              Open any conversation and click <strong>Export EPUB</strong> to publish a formatted,
              validated EPUB 3 ebook. You can create unlimited independent editions as a discussion grows.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="epub-library-grid">
            {visibleEditions.map((ed) => {
              const sourceExists = conversations.some((c) => c.id === ed.conversationId);
              const siblingCount = editionCountsByConv.get(ed.conversationId) ?? 1;
              const isEditing = editingId === ed.id;
              const isSelected = selectedIds.has(ed.id);

              return (
                <article
                  key={ed.id}
                  data-testid={`epub-card-${ed.id}`}
                  className={`rounded-2xl bg-[var(--surface-card)] border p-4 flex flex-col gap-3.5 shadow-xs ${
                    isSelected ? 'border-indigo-500 ring-1 ring-indigo-500/40' : 'border-[var(--border-subtle)]'
                  }`}
                >
                  <div className="flex gap-3.5">
                    {selectionMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelect(ed.id)}
                        data-testid={`library-select-${ed.id}`}
                        className="self-start mt-1 text-indigo-600 dark:text-indigo-400 cursor-pointer shrink-0"
                        aria-label={`Select ${ed.bookTitle}`}
                      >
                        {isSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                      </button>
                    )}
                    <img
                      src={ed.coverDataUrl}
                      alt={`${ed.bookTitle} cover`}
                      className="w-20 h-30 object-cover rounded-lg border border-[var(--border-subtle)] shadow-xs shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      {isEditing ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            value={editBookTitle}
                            onChange={(e) => setEditBookTitle(e.target.value)}
                            placeholder="Book Title"
                            className="w-full px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-indigo-500 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={editEditionName}
                            onChange={(e) => setEditEditionName(e.target.value)}
                            placeholder="Edition Name"
                            className="w-full px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                          />
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await renameEdition(ed.id, editEditionName, editBookTitle);
                                setEditingId(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-bold text-sm leading-snug break-words" data-testid="epub-card-title">
                              {ed.bookTitle}
                            </h3>
                            <div className="flex items-center gap-1 shrink-0">
                              {ed.isAnthology && (
                                <span
                                  data-testid="epub-card-anthology-badge"
                                  className="inline-flex items-center gap-0.5 text-[11px] px-1.5 py-0.5 rounded-full bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                                >
                                  <Layers className="w-2.5 h-2.5" />
                                  Anthology
                                </span>
                              )}
                              <span
                                title="Passed structural, XHTML, manifest, link & message completeness validation"
                                className="inline-flex items-center gap-0.5 text-xs px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              >
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                EPUB 3
                              </span>
                            </div>
                          </div>
                          <div className="text-xs font-medium text-indigo-600 dark:text-indigo-400" data-testid="epub-card-edition">
                            {ed.editionName}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            {ed.messageCountSnapshot} messages · {ed.chapterCount} ch ·{' '}
                            {formatBytes(ed.fileSizeBytes)} · {formatRelativeDate(ed.createdAt)}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] truncate">
                            Source: {ed.conversationTitleSnapshot}
                          </div>
                          <div
                            className="text-xs font-mono text-[var(--text-secondary)] opacity-75 truncate"
                            data-testid="epub-card-sha256"
                          >
                            SHA-256: {ed.fileSha256}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Primary Delivery & Preview Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
                    <button
                      type="button"
                      data-testid={`library-preview-${ed.id}`}
                      onClick={() => handleOpenPreview(ed)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`library-download-${ed.id}`}
                      onClick={() => deliverEdition(ed.id, 'download')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isAndroidNative ? 'Save' : 'Download'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`library-kindle-${ed.id}`}
                      onClick={() => deliverEdition(ed.id, 'send_to_kindle')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Send to Kindle</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`library-kobo-${ed.id}`}
                      onClick={() => openKoboExportModal([ed.id])}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      <span>Export to Kobo</span>
                    </button>

                    {isAndroidNative && (
                      <button
                        type="button"
                        onClick={() => deliverEdition(ed.id, 'open_with_ereader')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-medium cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>Open with E-Reader</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => deliverEdition(ed.id, 'share_epub')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-medium cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share</span>
                    </button>

                    <div className="flex items-center gap-1 ml-auto">
                      {sourceExists && (
                        <>
                          <button
                            type="button"
                            onClick={() => openConversation(ed.conversationId)}
                            title="Open source conversation"
                            data-testid={`library-open-source-${ed.id}`}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-indigo-600 hover:bg-indigo-500/10 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEpubCustomizer(ed.conversationId)}
                            title="Create another edition from source conversation"
                            data-testid={`library-new-edition-${ed.id}`}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-indigo-600 hover:bg-indigo-500/10 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      {siblingCount > 1 && !filterConversationId && (
                        <button
                          type="button"
                          onClick={() => setFilterConversationId(ed.conversationId)}
                          className="px-2 py-1 rounded-lg text-xs font-semibold bg-[var(--surface-elevated)] border border-[var(--border-subtle)] cursor-pointer"
                        >
                          {siblingCount} eds
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(ed.id);
                          setEditBookTitle(ed.bookTitle);
                          setEditEditionName(ed.editionName);
                        }}
                        aria-label="Rename edition"
                        className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteEdition(ed.id)}
                        aria-label="Delete edition"
                        data-testid={`library-delete-${ed.id}`}
                        className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive E-Ink Reader Simulator Modal */}
      {previewState && (
        <EpubLibraryPreviewModal
          bookTitle={previewState.edition.bookTitle}
          editionName={previewState.edition.editionName}
          epubBytes={previewState.bytes}
          onClose={() => setPreviewState(null)}
        />
      )}
    </div>
  );
};
