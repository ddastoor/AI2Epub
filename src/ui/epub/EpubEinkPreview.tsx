import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Monitor, Smartphone, Tablet, X } from 'lucide-react';
import { readZipArchive } from '@/core/epub/zip-writer';

export interface PreviewPage {
  title: string;
  html: string;
}

type DeviceFrame = 'kindle' | 'kobo' | 'tablet';
type EinkTheme = 'light' | 'sepia' | 'dark';

const FRAME_SPECS: Record<DeviceFrame, { label: string; maxWidthClass: string; badge: string }> = {
  kindle: { label: 'Kindle Paperwhite', maxWidthClass: 'max-w-[380px]', badge: '6.8" E-Ink' },
  kobo: { label: 'Kobo Clara / Libra', maxWidthClass: 'max-w-[440px]', badge: '7" Carta' },
  tablet: { label: 'Tablet / Reader', maxWidthClass: 'max-w-full', badge: 'Wide' },
};

const THEME_STYLES: Record<EinkTheme, { label: string; bg: string; fg: string; border: string }> = {
  light: {
    label: 'Paperwhite',
    bg: '#faf9f5',
    fg: '#1a1917',
    border: 'border-stone-300',
  },
  sepia: {
    label: 'Warm Sepia',
    bg: '#f4ecd8',
    fg: '#3b2f21',
    border: 'border-amber-300/80',
  },
  dark: {
    label: 'Night E-Ink',
    bg: '#161618',
    fg: '#e4e4e7',
    border: 'border-zinc-700',
  },
};

/**
 * Scopes raw EPUB stylesheet selectors inside `.epub-eink-page` so simulated reader styles
 * never leak onto the host application layout.
 */
export function scopeEpubPreviewHtml(rawHtml: string): string {
  return rawHtml.replace(/<style>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
    const scoped = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\})\s*([^{}@]+)\{/g, (_rule, brace: string, selectorList: string) => {
        const mapped = selectorList
          .split(',')
          .map((sel) => {
            const s = sel.trim();
            if (!s) return s;
            if (s === 'html' || s === 'body') return '.epub-eink-page';
            return `.epub-eink-page ${s}`;
          })
          .join(', ');
        return `${brace}\n${mapped} {`;
      });
    return `<style>${scoped}</style>`;
  });
}
export const EpubEinkPreview: React.FC<{
  pages: PreviewPage[];
  initialIndex?: number;
  compact?: boolean;
}> = ({ pages, initialIndex = 0, compact = false }) => {
  const [pageIdx, setPageIdx] = useState(initialIndex);
  const [device, setDevice] = useState<DeviceFrame>('kindle');
  const [einkTheme, setEinkTheme] = useState<EinkTheme>('light');
  const [fontScalePct, setFontScalePct] = useState(100);

  const safeIdx = Math.min(Math.max(0, pageIdx), Math.max(0, pages.length - 1));
  const current = pages[safeIdx];
  const themeStyle = THEME_STYLES[einkTheme];
  const frameSpec = FRAME_SPECS[device];
  const scopedHtml = useMemo(
    () => (current ? scopeEpubPreviewHtml(current.html) : ''),
    [current],
  );

  if (!current) {
    return (
      <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
        No preview pages available.
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="epub-eink-preview">
      {/* Simulator Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs">
        {/* Device Viewport Switcher */}
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'kindle', icon: Smartphone },
              { id: 'kobo', icon: BookOpen },
              { id: 'tablet', icon: Tablet },
            ] as const
          ).map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`preview-device-${id}`}
              onClick={() => setDevice(id)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-medium cursor-pointer ${
                device === id
                  ? 'bg-indigo-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{id === 'kindle' ? 'Kindle' : id === 'kobo' ? 'Kobo' : 'Tablet'}</span>
            </button>
          ))}
        </div>

        {/* Paper Theme Switcher */}
        <div className="flex items-center gap-1">
          {(['light', 'sepia', 'dark'] as EinkTheme[]).map((t) => (
            <button
              key={t}
              type="button"
              data-testid={`preview-theme-${t}`}
              onClick={() => setEinkTheme(t)}
              className={`px-2 py-1 rounded-lg font-medium border cursor-pointer ${
                einkTheme === t
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {THEME_STYLES[t].label}
            </button>
          ))}
        </div>

        {/* Font Size & Chapter Picker */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFontScalePct((s) => Math.max(80, s - 10))}
            className="px-1.5 py-1 rounded border border-[var(--border-subtle)] hover:border-indigo-400 font-semibold cursor-pointer"
            title="Decrease simulated e-reader font size"
          >
            A-
          </button>
          <span className="text-[11px] font-mono w-9 text-center">{fontScalePct}%</span>
          <button
            type="button"
            onClick={() => setFontScalePct((s) => Math.min(140, s + 10))}
            className="px-1.5 py-1 rounded border border-[var(--border-subtle)] hover:border-indigo-400 font-semibold cursor-pointer"
            title="Increase simulated e-reader font size"
          >
            A+
          </button>
        </div>
      </div>

      {/* TOC Chapter Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={safeIdx <= 0}
          onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] disabled:opacity-40 text-xs cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Prev</span>
        </button>

        <select
          value={safeIdx}
          onChange={(e) => setPageIdx(Number(e.target.value))}
          data-testid="preview-chapter-select"
          className="flex-1 max-w-sm px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs truncate"
        >
          {pages.map((p, idx) => (
            <option key={idx} value={idx}>
              {idx + 1}/{pages.length} · {p.title}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={safeIdx >= pages.length - 1}
          onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] disabled:opacity-40 text-xs cursor-pointer"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Simulated E-Reader Bezel & Reflowable Page */}
      <div className="flex justify-center">
        <div
          className={`w-full ${frameSpec.maxWidthClass} rounded-2xl border-4 ${themeStyle.border} shadow-inner overflow-hidden transition-all`}
          style={{ backgroundColor: themeStyle.bg, color: themeStyle.fg }}
        >
          <div className="flex items-center justify-between px-4 py-1.5 text-[10px] uppercase tracking-wider opacity-65 border-b border-current/15">
            <span>{frameSpec.label} ({frameSpec.badge})</span>
            <span className="truncate max-w-[55%]">{current.title}</span>
          </div>
          <div
            data-testid="preview-eink-viewport"
            className={`epub-eink-page ${compact ? 'max-h-72' : 'max-h-[58vh]'} overflow-y-auto px-5 py-4`}
            style={{
              fontSize: `${fontScalePct}%`,
              backgroundColor: themeStyle.bg,
              color: themeStyle.fg,
            }}
            dangerouslySetInnerHTML={{ __html: scopedHtml }}
          />
        </div>
      </div>
    </div>
  );
};

/**
 * Unpacks a real saved EPUB 3 binary archive into previewable HTML chapters
 * with inline data-URI assets so any book in the EPUB Library can be inspected right inside the app.
 */
export function extractPreviewPagesFromEpubBytes(epubBytes: Uint8Array): PreviewPage[] {
  const entries = readZipArchive(epubBytes);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const dec = new TextDecoder('utf-8');

  const cssEntry = byPath.get('OEBPS/styles/ebook.css');
  const css = cssEntry ? dec.decode(cssEntry.data) : '';

  // Convert binary assets (images/SVGs) to data URIs for self-contained preview rendering
  const assetDataUrls = new Map<string, string>();
  for (const e of entries) {
    if (e.path.startsWith('OEBPS/images/')) {
      const ext = e.path.split('.').pop()?.toLowerCase() ?? 'png';
      const mime =
        ext === 'svg'
          ? 'image/svg+xml'
          : ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : ext === 'webp'
              ? 'image/webp'
              : 'image/png';
      const relFromOebps = e.path.replace(/^OEBPS\//, '');
      const relFromChapter = `../${relFromOebps}`;
      let bin = '';
      for (let i = 0; i < e.data.length; i++) bin += String.fromCharCode(e.data[i]);
      const dataUrl = `data:${mime};base64,${btoa(bin)}`;
      assetDataUrls.set(relFromOebps, dataUrl);
      assetDataUrls.set(relFromChapter, dataUrl);
    }
  }

  // Read reading order from OPF spine
  const opfEntry = byPath.get('OEBPS/content.opf');
  const opfText = opfEntry ? dec.decode(opfEntry.data) : '';
  const manifestHref = new Map<string, string>();
  const itemRe = /<item\s+([^>]+?)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opfText)) !== null) {
    const id = /\bid="([^"]+)"/.exec(m[1])?.[1];
    const href = /\bhref="([^"]+)"/.exec(m[1])?.[1];
    if (id && href) manifestHref.set(id, href);
  }

  const spineHrefs: string[] = [];
  const spineRe = /<itemref\s+([^>]+?)\/>/g;
  while ((m = spineRe.exec(opfText)) !== null) {
    const idref = /\bidref="([^"]+)"/.exec(m[1])?.[1];
    if (idref && manifestHref.has(idref)) {
      spineHrefs.push(manifestHref.get(idref)!);
    }
  }

  const pages: PreviewPage[] = [];
  for (const href of spineHrefs) {
    const entry = byPath.get(`OEBPS/${href}`);
    if (!entry) continue;
    const xhtml = dec.decode(entry.data);
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(xhtml);
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(xhtml);
    if (!bodyMatch) continue;
    let bodyHtml = bodyMatch[1];
    for (const [rel, dataUrl] of assetDataUrls) {
      bodyHtml = bodyHtml.split(`src="${rel}"`).join(`src="${dataUrl}"`);
    }
    pages.push({
      title: (titleMatch?.[1] || href).trim(),
      html: `<style>${css}</style>${bodyHtml}`,
    });
  }

  return pages;
}

export const EpubLibraryPreviewModal: React.FC<{
  bookTitle: string;
  editionName: string;
  epubBytes: Uint8Array;
  onClose: () => void;
}> = ({ bookTitle, editionName, epubBytes, onClose }) => {
  const pages = useMemo(() => extractPreviewPagesFromEpubBytes(epubBytes), [epubBytes]);

  return (
    <div
      data-testid="library-preview-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
          <div className="flex items-center gap-2 min-w-0">
            <Monitor className="w-4 h-4 text-indigo-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">{bookTitle}</h2>
              <p className="text-xs text-[var(--text-secondary)] truncate">
                {editionName} · Interactive E-Ink Preview ({pages.length} sections unpacked from saved EPUB)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="library-preview-close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <EpubEinkPreview pages={pages} initialIndex={pages.length > 1 ? 1 : 0} />
        </div>
      </div>
    </div>
  );
};
