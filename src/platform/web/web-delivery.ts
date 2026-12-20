import type { EpubEdition } from '@/core/types';
import { sanitizeFilename } from '@/core/utils/ids';
import type { DeliveryResult, EpubDeliveryAdapter } from '@/platform/storage-types';

export const AMAZON_SEND_TO_KINDLE_URL = 'https://www.amazon.com/sendtokindle';

export function buildEpubFilename(edition: EpubEdition): string {
  const titlePart = sanitizeFilename(edition.bookTitle, 'ebook');
  const editionPart = sanitizeFilename(edition.editionName, '');
  if (editionPart && editionPart.toLowerCase() !== titlePart.toLowerCase()) {
    return `${titlePart}-${editionPart}.epub`;
  }
  return `${titlePart}.epub`;
}

function triggerBrowserDownload(filename: string, epubBytes: Uint8Array): void {
  const copy = new Uint8Array(epubBytes.byteLength);
  copy.set(epubBytes);
  const blob = new Blob([copy.buffer], { type: 'application/epub+zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export class WebEpubDelivery implements EpubDeliveryAdapter {
  readonly platform = 'web' as const;

  async downloadOrSaveToDevice(
    edition: EpubEdition,
    epubBytes: Uint8Array,
  ): Promise<DeliveryResult> {
    const filename = buildEpubFilename(edition);
    triggerBrowserDownload(filename, epubBytes);
    return {
      success: true,
      action: 'download',
      message: `Downloaded "${filename}" (${(epubBytes.byteLength / 1024).toFixed(1)} KB). Transfer it to Kobo via USB/wireless import, Kindle via Send to Kindle, or open in any EPUB reader.`,
    };
  }

  async sendToKindle(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    const filename = buildEpubFilename(edition);
    triggerBrowserDownload(filename, epubBytes);
    const opened = window.open(AMAZON_SEND_TO_KINDLE_URL, '_blank', 'noopener,noreferrer');
    return {
      success: true,
      action: 'send_to_kindle',
      targetApp: 'Amazon Send to Kindle (Web)',
      message: opened
        ? `Downloaded "${filename}" and opened Amazon's official Send to Kindle page. Upload the downloaded EPUB file there to deliver it to your Kindle library.`
        : `Downloaded "${filename}". Pop-up was blocked — open ${AMAZON_SEND_TO_KINDLE_URL} manually and upload the downloaded EPUB file.`,
    };
  }

  async openWithEreader(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    return this.downloadOrSaveToDevice(edition, epubBytes);
  }

  async shareEpub(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    const filename = buildEpubFilename(edition);
    const copy = new Uint8Array(epubBytes.byteLength);
    copy.set(epubBytes);
    const file = new File([copy.buffer], filename, { type: 'application/epub+zip' });

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({
          title: edition.bookTitle,
          text: `${edition.bookTitle} (${edition.editionName}) — EPUB 3 Ebook`,
          files: [file],
        });
        return {
          success: true,
          action: 'share_epub',
          message: `Shared "${filename}" using the system share sheet.`,
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return {
            success: false,
            action: 'share_epub',
            message: 'Sharing cancelled.',
          };
        }
      }
    }

    triggerBrowserDownload(filename, epubBytes);
    return {
      success: true,
      action: 'download',
      usedFallback: true,
      message: `Web Share for EPUB files is not supported in this browser; downloaded "${filename}" instead.`,
    };
  }
}
