import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import katex from 'katex';

const md = new MarkdownIt({
  html: false,
  xhtmlOut: false,
  breaks: true,
  linkify: true,
  typographer: false,
  highlight(str: string, lang: string): string {
    const safeLang = (lang || '').trim().toLowerCase();
    let highlighted: string;
    try {
      if (safeLang && hljs.getLanguage(safeLang)) {
        highlighted = hljs.highlight(str, { language: safeLang, ignoreIllegals: true }).value;
      } else {
        highlighted = md.utils.escapeHtml(str);
      }
    } catch {
      highlighted = md.utils.escapeHtml(str);
    }

    const encodedRaw = encodeURIComponent(str);
    const label = safeLang || 'code';
    return (
      `<div class="code-block-wrapper my-3 rounded-lg overflow-hidden border border-slate-700/60 bg-[#16181f]">` +
      `<div class="flex items-center justify-between px-3 py-1.5 text-xs bg-[#1e212b] text-slate-300 border-b border-slate-700/60">` +
      `<span class="font-mono uppercase tracking-wider text-[11px]">${md.utils.escapeHtml(label)}</span>` +
      `<button type="button" data-copy-code="${encodedRaw}" class="ai2epub-copy-code-btn px-2 py-0.5 rounded bg-slate-700/70 hover:bg-slate-600 text-slate-100 transition-colors cursor-pointer">Copy</button>` +
      `</div>` +
      `<pre class="!m-0 !border-0 !rounded-none"><code class="hljs language-${md.utils.escapeHtml(label)}">${highlighted}</code></pre>` +
      `</div>`
    );
  },
});

// Safe external links opening in new tab
const defaultLinkOpen =
  md.renderer.rules.link_open ||
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLinkOpen(tokens, idx, options, env, self);
};

/**
 * Renders chat Markdown with GFM tables, syntax-highlighted code blocks (with copy triggers),
 * and KaTeX inline/display mathematical expressions.
 */
export function renderChatMarkdownToHtml(rawMarkdown: string): string {
  if (!rawMarkdown) return '';

  // Protect fenced code blocks from math extraction
  const fences: string[] = [];
  let working = rawMarkdown.replace(/\r\n/g, '\n').replace(
    /^```[\s\S]*?^```[ \t]*$/gm,
    (match) => {
      const idx = fences.length;
      fences.push(match);
      return `@@CODEFENCE_${idx}@@`;
    },
  );

  // Extract math blocks & inline math and render with KaTeX safely
  const mathPlaceholders: string[] = [];
  const renderMath = (expr: string, displayMode: boolean): string => {
    try {
      return katex.renderToString(expr.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return `<code>${md.utils.escapeHtml(expr)}</code>`;
    }
  };

  working = working.replace(
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g,
    (_m, g1: string | undefined, g2: string | undefined) => {
      const idx = mathPlaceholders.length;
      mathPlaceholders.push(renderMath(g1 ?? g2 ?? '', true));
      return `@@MATHBLOCK_${idx}@@`;
    },
  );

  working = working.replace(
    /\\\(([^)\n]+?)\\\)|(?<![\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g,
    (full, g1: string | undefined, g2: string | undefined) => {
      const expr = (g1 ?? g2 ?? '').trim();
      if (!expr || /^\d[\d,.]*$/.test(expr)) return full;
      const idx = mathPlaceholders.length;
      mathPlaceholders.push(renderMath(expr, false));
      return `@@MATHINLINE_${idx}@@`;
    },
  );

  // Restore code fences before markdown-it rendering
  fences.forEach((fence, idx) => {
    working = working.replace(`@@CODEFENCE_${idx}@@`, fence);
  });

  let html = md.render(working);

  mathPlaceholders.forEach((rendered, idx) => {
    html = html
      .replace(`<p>@@MATHBLOCK_${idx}@@</p>`, `<div class="my-2 overflow-x-auto">${rendered}</div>`)
      .replace(`@@MATHBLOCK_${idx}@@`, `<div class="my-2 overflow-x-auto">${rendered}</div>`)
      .replace(`@@MATHINLINE_${idx}@@`, rendered);
  });

  return html;
}
