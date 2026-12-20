import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Share2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChapterBreakSpec,
  ChatMessage,
  Conversation,
  EpubChapterMode,
  EpubCoverTemplate,
  EpubExportSettings,
} from '@/core/types';
import { computeAutoLogicalChapterBreaks } from '@/core/epub/chapter-organizer';
import {
  createDefaultEpubSettings,
  type GeneratedEpubArtifact,
} from '@/core/epub/epub-generator';
import { suggestChapterBreaksWithAi } from '@/core/chat/ai-chapter-planner';
import { useApp } from '@/core/store/AppContext';
import { getPlatformServices } from '@/platform';
import { formatBytes } from '@/core/utils/ids';

const COVER_TEMPLATES: Array<{ id: EpubCoverTemplate; label: string; swatch: string }> = [
  { id: 'editorial_classic', label: 'Editorial Classic', swatch: 'bg-[#f8f5ef] border-indigo-600' },
  { id: 'midnight_slate', label: 'Midnight Slate', swatch: 'bg-[#0f172a] border-indigo-400' },
  { id: 'warm_linen', label: 'Warm Linen', swatch: 'bg-[#fdf8f3] border-amber-700' },
  { id: 'botanical_ink', label: 'Botanical Ink', swatch: 'bg-[#0d2622] border-emerald-400' },
];

export const EpubCustomizerModal: React.FC = () => {
  const {
    epubModalConversationId,
    closeEpubCustomizer,
    preferences,
    accounts,
    activeAccountId,
    activeModel,
    isAndroidNative,
    createEpubEdition,
    deliverEdition,
    pushToast,
    setActiveNav,
  } = useApp();

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [settings, setSettings] = useState<EpubExportSettings | null>(null);
  const [chapterBreaks, setChapterBreaks] = useState<ChapterBreakSpec[]>([]);
  const [generating, setGenerating] = useState(false);
  const [aiSplitting, setAiSplitting] = useState(false);
  const [createdArtifact, setCreatedArtifact] = useState<GeneratedEpubArtifact | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!epubModalConversationId) {
      setConversation(null);
      setMessages([]);
      setSettings(null);
      setCreatedArtifact(null);
      setErrorMsg(null);
      return;
    }

    let alive = true;
    const { storage } = getPlatformServices();
    Promise.all([
      storage.getConversation(epubModalConversationId),
      storage.getMessages(epubModalConversationId),
      storage.listEditions(epubModalConversationId),
    ]).then(([conv, msgs, existingEds]) => {
      if (!alive || !conv) return;
      setConversation(conv);
      setMessages(msgs);
      setSettings(createDefaultEpubSettings(conv, preferences.defaultAuthorName, existingEds.length));
      setChapterBreaks(computeAutoLogicalChapterBreaks(msgs));
      setCreatedArtifact(null);
      setErrorMsg(null);
    });
    return () => {
      alive = false;
    };
  }, [epubModalConversationId, preferences.defaultAuthorName]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) ?? accounts[0],
    [accounts, activeAccountId],
  );

  if (!epubModalConversationId || !conversation || !settings) {
    return null;
  }

  const updateSetting = <K extends keyof EpubExportSettings>(
    key: K,
    value: EpubExportSettings[K],
  ) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      // Normalize uploaded cover image to PNG via Canvas if possible
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1600;
        canvas.height = 2400;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, 1600, 2400);
          const scale = Math.max(1600 / img.width, 2400 / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (1600 - w) / 2, (2400 - h) / 2, w, h);
          updateSetting('customCoverDataUrl', canvas.toDataURL('image/png'));
          updateSetting('coverTemplate', 'custom_image');
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleAiSuggestSplits = async () => {
    if (!activeAccount || !activeModel) {
      pushToast({
        kind: 'warning',
        title: 'API key required for AI chapter suggestions',
        detail: 'Offline automatic logical chapter splits are already ready below.',
      });
      return;
    }
    const { vault } = getPlatformServices();
    const rawKey = await vault.getSecret(activeAccount.credentialRef);
    if (!rawKey) {
      pushToast({ kind: 'warning', title: 'Unlock or configure your API key first' });
      return;
    }
    setAiSplitting(true);
    try {
      const suggested = await suggestChapterBreaksWithAi({
        messages,
        account: activeAccount,
        apiKey: rawKey,
        model: activeModel,
      });
      setChapterBreaks(suggested);
      pushToast({
        kind: 'success',
        title: `AI suggested ${suggested.length} logical chapters`,
        detail: 'All original messages remain 100% verbatim.',
      });
    } catch (err) {
      pushToast({
        kind: 'warning',
        title: 'Using local offline topic segmentation',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAiSplitting(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setErrorMsg(null);
    try {
      const finalSettings: EpubExportSettings = {
        ...settings,
        customChapterBreaks: settings.chapterMode === 'auto_logical' ? chapterBreaks : undefined,
      };
      const artifact = await createEpubEdition(conversation.id, finalSettings);
      setCreatedArtifact(artifact);
      setPreviewIndex(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      data-testid="epub-customizer-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-indigo-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                Create Universal EPUB 3 Ebook
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                Source: {conversation.title} · {messages.length} persisted messages · Compatible
                with Kindle, Kobo &amp; EPUB 3 readers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeEpubCustomizer}
            aria-label="Close EPUB customizer"
            data-testid="epub-modal-close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success / Delivery State OR Customization Form */}
        {createdArtifact ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-5" data-testid="epub-created-success">
            <div className="flex flex-col sm:flex-row gap-4 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
              <img
                src={createdArtifact.edition.coverDataUrl}
                alt="Generated EPUB cover"
                className="w-24 h-36 object-cover rounded-lg border border-[var(--border-subtle)] shadow-sm shrink-0"
              />
              <div className="space-y-1.5 flex-1">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Validated EPUB 3 Created &amp; Saved to EPUB Library</span>
                </div>
                <div className="text-base font-bold">{createdArtifact.edition.bookTitle}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Edition: <strong>{createdArtifact.edition.editionName}</strong> ·{' '}
                  {createdArtifact.edition.messageCountSnapshot} messages ·{' '}
                  {createdArtifact.edition.chapterCount} chapter
                  {createdArtifact.edition.chapterCount === 1 ? '' : 's'} ·{' '}
                  {formatBytes(createdArtifact.edition.fileSizeBytes)}
                </div>
                <div className="text-[11px] font-mono text-[var(--text-secondary)] break-all">
                  SHA-256: {createdArtifact.edition.fileSha256.slice(0, 24)}...
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] pt-1">
                  Your conversation remains open and editable — you can continue chatting anytime
                  and create future editions without altering this snapshot.
                </p>
              </div>
            </div>

            {/* Delivery Workflows (Kindle, Kobo, Universal Readers) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="epub-download-btn"
                onClick={() => deliverEdition(createdArtifact.edition.id, 'download')}
                className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{isAndroidNative ? 'Save EPUB to Device' : 'Download EPUB (Kobo / Universal)'}</span>
              </button>

              <button
                type="button"
                data-testid="epub-send-kindle-btn"
                onClick={() => deliverEdition(createdArtifact.edition.id, 'send_to_kindle')}
                className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Send to Kindle</span>
              </button>

              {isAndroidNative && (
                <button
                  type="button"
                  onClick={() => deliverEdition(createdArtifact.edition.id, 'open_with_ereader')}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-semibold cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Open with Another E-Reader (Kobo / Others)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => deliverEdition(createdArtifact.edition.id, 'share_epub')}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-semibold cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>Share EPUB</span>
              </button>
            </div>

            {/* Interactive Preview of Generated Chapters */}
            {createdArtifact.previewHtmlPages.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Ebook Chapter Preview</span>
                  </span>
                  <select
                    value={previewIndex}
                    onChange={(e) => setPreviewIndex(Number(e.target.value))}
                    className="px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    {createdArtifact.previewHtmlPages.map((p, idx) => (
                      <option key={idx} value={idx}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div
                  className="rounded-xl border border-[var(--border-subtle)] bg-[#faf9f5] text-[#1c1917] p-5 max-h-72 overflow-y-auto text-sm"
                  dangerouslySetInnerHTML={{
                    __html: createdArtifact.previewHtmlPages[previewIndex]?.html || '',
                  }}
                />
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => {
                  closeEpubCustomizer();
                  setActiveNav('library');
                }}
                data-testid="epub-goto-library-btn"
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Open EPUB Library →
              </button>
              <button
                type="button"
                onClick={closeEpubCustomizer}
                className="px-4 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
              >
                Back to Chat
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 whitespace-pre-wrap">
                  {errorMsg}
                </div>
              )}

              {/* Book Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Book Title</label>
                  <input
                    type="text"
                    value={settings.bookTitle}
                    onChange={(e) => updateSetting('bookTitle', e.target.value)}
                    data-testid="epub-book-title-input"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Edition Name</label>
                  <input
                    type="text"
                    value={settings.editionName}
                    onChange={(e) => updateSetting('editionName', e.target.value)}
                    data-testid="epub-edition-name-input"
                    placeholder="e.g., Original Discussion, Updated Edition"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Subtitle (optional)</label>
                  <input
                    type="text"
                    value={settings.subtitle || ''}
                    onChange={(e) => updateSetting('subtitle', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Author</label>
                  <input
                    type="text"
                    value={settings.author}
                    onChange={(e) => updateSetting('author', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  />
                </div>
              </div>

              {/* Chapter Organization (Options A, B, C) */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold">Chapter Organization</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    {
                      id: 'continuous' as EpubChapterMode,
                      title: 'A. Continuous',
                      desc: 'Entire conversation in one seamless chapter',
                    },
                    {
                      id: 'qa_chapters' as EpubChapterMode,
                      title: 'B. Q&A Chapters',
                      desc: 'Each question & response is its own chapter',
                    },
                    {
                      id: 'auto_logical' as EpubChapterMode,
                      title: 'C. Logical Topics',
                      desc: 'Automatic topical chapters (100% verbatim)',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`epub-chapter-mode-${opt.id}`}
                      onClick={() => updateSetting('chapterMode', opt.id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        settings.chapterMode === opt.id
                          ? 'bg-indigo-600/12 border-indigo-500 text-[var(--text-primary)]'
                          : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {opt.title}
                      </div>
                      <div className="text-[11px] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>

                {/* Editable Split Preview for Option C */}
                {settings.chapterMode === 'auto_logical' && (
                  <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium">
                        Logical Chapters ({chapterBreaks.length} detected — verbatim messages preserved)
                      </span>
                      <button
                        type="button"
                        disabled={aiSplitting}
                        onClick={handleAiSuggestSplits}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>
                          {aiSplitting ? 'Suggesting...' : 'Suggest Chapter Breaks & Titles with AI'}
                        </span>
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {chapterBreaks.map((br, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs">
                          <span className="text-[10px] font-mono text-[var(--text-secondary)] w-14 shrink-0">
                            Msg #{br.startMessageIndex + 1}
                          </span>
                          <input
                            type="text"
                            value={br.title}
                            onChange={(e) => {
                              const next = [...chapterBreaks];
                              next[idx] = { ...next[idx], title: e.target.value };
                              setChapterBreaks(next);
                            }}
                            className="flex-1 px-2 py-1 rounded bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Cover Template & Custom Cover Upload */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold">Cover Design (1600×2400 PNG)</label>
                  <label className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Upload Custom Image</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleCoverUpload}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {COVER_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => updateSetting('coverTemplate', tpl.id)}
                      className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs cursor-pointer ${
                        settings.coverTemplate === tpl.id
                          ? 'border-indigo-500 bg-indigo-500/10 font-semibold'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)]'
                      }`}
                    >
                      <span className={`w-4 h-6 rounded border-2 shrink-0 ${tpl.swatch}`} />
                      <span className="truncate">{tpl.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Reflowable Typography Settings */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Font Family</label>
                  <select
                    value={settings.fontFamily}
                    onChange={(e) =>
                      updateSetting(
                        'fontFamily',
                        e.target.value as EpubExportSettings['fontFamily'],
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="reader_default">Reader Default (Best for Kindle &amp; Kobo)</option>
                    <option value="serif">Serif (Georgia / Book)</option>
                    <option value="sans-serif">Sans-Serif</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Relative Font Scale</label>
                  <select
                    value={String(settings.fontSizeScale)}
                    onChange={(e) => updateSetting('fontSizeScale', Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="0.9">Compact (0.9em)</option>
                    <option value="1">Standard (1.0em)</option>
                    <option value="1.15">Large (1.15em)</option>
                    <option value="1.3">Extra Large (1.3em)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Line Spacing</label>
                  <select
                    value={String(settings.lineHeight)}
                    onChange={(e) => updateSetting('lineHeight', Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="1.45">Tight (1.45)</option>
                    <option value="1.6">Comfortable (1.60)</option>
                    <option value="1.75">Airy (1.75)</option>
                  </select>
                </div>
              </div>

              {/* Content Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {[
                  { key: 'includeUserQuestions' as const, label: 'Include user questions' },
                  { key: 'includeTimestamps' as const, label: 'Include message timestamps' },
                  {
                    key: 'includeProviderMetadata' as const,
                    label: 'Include AI provider, model & thinking metadata',
                  },
                  { key: 'includeToc' as const, label: 'Include Table of Contents in reading flow' },
                  { key: 'showChapterNumbers' as const, label: 'Number chapters automatically' },
                  {
                    key: 'includeReasoningSummaries' as const,
                    label: 'Include provider reasoning summaries (optional)',
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-center gap-2 p-2 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settings[opt.key])}
                      onChange={(e) => updateSetting(opt.key, e.target.checked)}
                      className="rounded border-slate-400 text-indigo-600"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] shrink-0">
              <span className="text-[11px] text-[var(--text-secondary)]">
                Reflowable EPUB 3 · Validated automatically before saving
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeEpubCustomizer}
                  className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleGenerate}
                  data-testid="epub-generate-submit-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>{generating ? 'Generating & Validating...' : 'Create & Validate EPUB'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
