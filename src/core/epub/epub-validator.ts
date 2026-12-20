import type { EpubValidationSummary } from '@/core/types';
import { readZipArchive, type ParsedZipEntry } from '@/core/epub/zip-writer';

export interface ValidateEpubOptions {
  expectedMessageIds?: string[];
  expectedMinimumChapters?: number;
}

/**
 * Pure TypeScript, zero-backend in-app EPUB 3.3 structural, XML/XHTML, manifest,
 * internal-link, and message-completeness validator.
 * Runs synchronously/in-memory on EVERY generated EPUB before saving or presenting success.
 */
export function validateEpubBinary(
  epubBytes: Uint8Array,
  options: ValidateEpubOptions = {},
): EpubValidationSummary {
  const errors: string[] = [];
  const warnings: string[] = [];
  const dec = new TextDecoder('utf-8');

  let entries: ParsedZipEntry[] = [];
  try {
    entries = readZipArchive(epubBytes);
  } catch (err) {
    return {
      valid: false,
      errors: [`ZIP container integrity failure: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
      messageCountVerified: 0,
      checkedAt: new Date().toISOString(),
    };
  }

  const byPath = new Map<string, ParsedZipEntry>(entries.map((e) => [e.path, e]));

  // 1. OCF Mimetype checks (must be entry #0 at offset 0, uncompressed, extraFieldLength == 0)
  const firstEntry = entries[0];
  if (!firstEntry || firstEntry.path !== 'mimetype') {
    errors.push('OCF violation: "mimetype" must be the very first entry in the EPUB ZIP archive.');
  } else {
    if (firstEntry.localHeaderOffset !== 0) {
      errors.push('OCF violation: "mimetype" entry must begin at byte offset 0.');
    }
    if (firstEntry.compressionMethod !== 0) {
      errors.push('OCF violation: "mimetype" entry must be stored uncompressed (method 0).');
    }
    if (firstEntry.extraFieldLength !== 0) {
      errors.push('OCF violation: "mimetype" local header extra field length must be 0.');
    }
    const mimeStr = dec.decode(firstEntry.data);
    if (mimeStr !== 'application/epub+zip') {
      errors.push(`OCF violation: invalid mimetype content "${mimeStr}".`);
    }
  }

  // 2. META-INF/container.xml
  const containerEntry = byPath.get('META-INF/container.xml');
  let opfPath = '';
  if (!containerEntry) {
    errors.push('Missing required META-INF/container.xml.');
  } else {
    const containerXml = dec.decode(containerEntry.data);
    validateXmlWellFormed(containerXml, 'META-INF/container.xml', errors);
    const rootfileMatch = /full-path="([^"]+)"/.exec(containerXml);
    if (!rootfileMatch) {
      errors.push('META-INF/container.xml does not declare a rootfile full-path.');
    } else {
      opfPath = rootfileMatch[1];
    }
  }

  // 3. Package Document (OPF 3.0)
  const opfEntry = opfPath ? byPath.get(opfPath) : undefined;
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifestItems = new Map<string, { href: string; mediaType: string; properties: string }>();
  const spineIdrefs: string[] = [];

  if (!opfEntry) {
    errors.push(`Referenced OPF package document "${opfPath}" is missing from archive.`);
  } else {
    const opfXml = dec.decode(opfEntry.data);
    validateXmlWellFormed(opfXml, opfPath, errors);

    if (!/version="3\.0"/.test(opfXml)) {
      errors.push(`${opfPath} must specify EPUB version="3.0".`);
    }
    if (!/<dc:identifier\b[^>]*>[^<]+<\/dc:identifier>/.test(opfXml)) {
      errors.push(`${opfPath} missing required <dc:identifier>.`);
    }
    if (!/<dc:title\b[^>]*>[^<]+<\/dc:title>/.test(opfXml)) {
      errors.push(`${opfPath} missing required <dc:title>.`);
    }
    if (!/<dc:language\b[^>]*>[^<]+<\/dc:language>/.test(opfXml)) {
      errors.push(`${opfPath} missing required <dc:language>.`);
    }
    if (!/<meta\s+property="dcterms:modified"[^>]*>[^<]+<\/meta>/.test(opfXml)) {
      errors.push(`${opfPath} missing required <meta property="dcterms:modified">.`);
    }

    // Parse manifest items
    const itemRegex = /<item\s+([^>]+?)\/>/g;
    let m: RegExpExecArray | null;
    while ((m = itemRegex.exec(opfXml)) !== null) {
      const attrs = m[1];
      const id = extractAttr(attrs, 'id');
      const href = extractAttr(attrs, 'href');
      const mediaType = extractAttr(attrs, 'media-type');
      const properties = extractAttr(attrs, 'properties');
      if (id && href) {
        manifestItems.set(id, { href, mediaType, properties });
        const resolved = normalizePosixPath(opfDir + href);
        if (!byPath.has(resolved)) {
          errors.push(`Manifest item "${id}" references missing resource "${resolved}".`);
        }
      }
    }

    // Verify required EPUB 3 nav document & cover-image
    const hasNav = Array.from(manifestItems.values()).some((it) =>
      it.properties.split(/\s+/).includes('nav'),
    );
    if (!hasNav) {
      errors.push(`${opfPath} manifest missing required EPUB 3 navigation document (properties="nav").`);
    }

    const hasCoverImage = Array.from(manifestItems.values()).some((it) =>
      it.properties.split(/\s+/).includes('cover-image'),
    );
    if (!hasCoverImage) {
      warnings.push(`${opfPath} does not declare a properties="cover-image" item.`);
    }

    // Parse spine
    const spineRegex = /<itemref\s+([^>]+?)\/>/g;
    while ((m = spineRegex.exec(opfXml)) !== null) {
      const idref = extractAttr(m[1], 'idref');
      if (idref) {
        spineIdrefs.push(idref);
        if (!manifestItems.has(idref)) {
          errors.push(`Spine references unknown manifest idref "${idref}".`);
        }
      }
    }

    if (spineIdrefs.length === 0) {
      errors.push(`${opfPath} spine is empty.`);
    }
    if (options.expectedMinimumChapters && spineIdrefs.length < options.expectedMinimumChapters) {
      errors.push(
        `Spine has ${spineIdrefs.length} documents, expected at least ${options.expectedMinimumChapters}.`,
      );
    }
  }

  // 4. Validate every XHTML/XML/SVG file in archive + internal links & fragments
  const fileIdsMap = new Map<string, Set<string>>();
  const internalLinks: Array<{ sourcePath: string; targetPath: string; fragment?: string }> = [];
  const foundMessageIds: string[] = [];

  for (const entry of entries) {
    if (/\.(xhtml|xml|opf|ncx|svg)$/i.test(entry.path)) {
      const text = dec.decode(entry.data);
      validateXmlWellFormed(text, entry.path, errors);

      // Collect element IDs for internal #fragment verification
      const idSet = new Set<string>();
      const idRegex = /\bid="([^"]+)"/g;
      let idMatch: RegExpExecArray | null;
      while ((idMatch = idRegex.exec(text)) !== null) {
        idSet.add(idMatch[1]);
        if (idMatch[1].startsWith('msg-')) {
          foundMessageIds.push(idMatch[1].slice(4));
        }
      }
      fileIdsMap.set(entry.path, idSet);

      if (entry.path.endsWith('.xhtml')) {
        const entryDir = entry.path.includes('/')
          ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1)
          : '';
        // Check local href and src references
        const refRegex = /\b(?:href|src)="([^"]+)"/g;
        let refMatch: RegExpExecArray | null;
        while ((refMatch = refRegex.exec(text)) !== null) {
          const rawRef = refMatch[1];
          if (
            !rawRef ||
            rawRef.startsWith('http://') ||
            rawRef.startsWith('https://') ||
            rawRef.startsWith('mailto:') ||
            rawRef.startsWith('data:')
          ) {
            continue;
          }
          const [relFile, fragment] = rawRef.split('#');
          const targetPath = relFile ? normalizePosixPath(entryDir + relFile) : entry.path;
          internalLinks.push({ sourcePath: entry.path, targetPath, fragment });
        }
      }
    }
  }

  for (const link of internalLinks) {
    if (!byPath.has(link.targetPath)) {
      errors.push(`Broken resource/link in "${link.sourcePath}": target "${link.targetPath}" does not exist.`);
      continue;
    }
    if (link.fragment) {
      const ids = fileIdsMap.get(link.targetPath);
      if (ids && !ids.has(link.fragment)) {
        errors.push(
          `Broken anchor in "${link.sourcePath}": fragment "#${link.fragment}" not found in "${link.targetPath}".`,
        );
      }
    }
  }

  // 5. Verify zero omitted messages compared to source conversation snapshot
  if (options.expectedMessageIds && options.expectedMessageIds.length > 0) {
    const foundSet = new Set(foundMessageIds);
    const missing = options.expectedMessageIds.filter((id) => !foundSet.has(id));
    if (missing.length > 0) {
      errors.push(
        `Content completeness check failed: ${missing.length} persisted conversation message(s) omitted from EPUB.`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    messageCountVerified: foundMessageIds.length,
    checkedAt: new Date().toISOString(),
  };
}

function extractAttr(attrText: string, name: string): string {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attrText);
  return match ? match[1] : '';
}

function normalizePosixPath(raw: string): string {
  const parts = raw.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function validateXmlWellFormed(xmlText: string, filePath: string, errors: string[]): void {
  // Check raw illegal XML 1.0 control chars
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xmlText)) {
    errors.push(`XML error in "${filePath}": contains illegal XML 1.0 control characters.`);
    return;
  }

  // Use native browser/jsdom strict XML parser when available
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const parseErr = doc.getElementsByTagName('parsererror')[0];
    if (parseErr) {
      errors.push(
        `XML well-formedness error in "${filePath}": ${(parseErr.textContent || '').trim().slice(0, 220)}`,
      );
      return;
    }
  }

  // Lightweight tag balance verifier (also runs in pure Node environment)
  const stripped = xmlText
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  const stack: string[] = [];
  const tagRegex = /<(\/?)([a-zA-Z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(stripped)) !== null) {
    const isClosing = match[1] === '/';
    const tagName = match[2];
    const attrsText = match[3] || '';
    const isSelfClosing = match[4] === '/';

    // Catch stray '/' outside attribute quotes inside opening/self-closing tags (e.g. malformed `<hr / />`)
    const attrsWithoutQuotedStrings = attrsText.replace(/"[^"]*"|'[^']*'/g, '');
    if (attrsWithoutQuotedStrings.includes('/')) {
      errors.push(
        `XML syntax error in "${filePath}": unexpected "/" inside <${tagName}> tag attributes.`,
      );
      return;
    }

    if (isSelfClosing) continue;
    if (!isClosing) {
      stack.push(tagName);
    } else {
      const top = stack.pop();
      if (top !== tagName) {
        errors.push(
          `XML tag mismatch in "${filePath}": expected </${top ?? 'EOF'}>, found </${tagName}>.`,
        );
        return;
      }
    }
  }

  if (stack.length > 0) {
    errors.push(`Unclosed XML tag(s) in "${filePath}": ${stack.join(', ')}.`);
  }
}
