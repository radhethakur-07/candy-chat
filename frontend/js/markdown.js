import { escapeHtml } from './ui.js';
import { icon } from './icons.js';

const CODE_EXTENSION_MAP = {
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  ts: 'ts',
  python: 'py',
  py: 'py',
  html: 'html',
  css: 'css',
  json: 'json',
  java: 'java',
  cpp: 'cpp',
  'c++': 'cpp',
  c: 'c',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  sql: 'sql',
  markdown: 'md',
  md: 'md',
  yaml: 'yml',
  yml: 'yml',
  xml: 'xml'
};

const KEYWORD_SET = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'async', 'await', 'import', 'from', 'export', 'default',
  'class', 'extends', 'new', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof',
  'def', 'elif', 'pass', 'yield', 'lambda', 'with', 'as', 'in', 'not', 'and', 'or',
  'True', 'False', 'None', 'null', 'undefined', 'true', 'false',
  'public', 'private', 'static', 'void', 'int', 'float', 'double', 'boolean', 'struct',
  'include', 'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'UPDATE', 'DELETE', 'JOIN',
  'ORDER', 'BY', 'GROUP', 'LIMIT'
]);

const CODE_TOKEN_REGEX = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#(?:[ \t][^\n]*|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export function highlightCodeLineSafe(rawCode) {
  const src = String(rawCode || '');
  let out = '';
  let lastIndex = 0;

  for (const match of src.matchAll(CODE_TOKEN_REGEX)) {
    const token = match[0];
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      out += escapeHtml(src.slice(lastIndex, idx));
    }

    if (token.startsWith('//') || token.startsWith('/*') || token.startsWith('#')) {
      out += `<span class="tok-comment">${escapeHtml(token)}</span>`;
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      out += `<span class="tok-string">${escapeHtml(token)}</span>`;
    } else if (/^\d/.test(token)) {
      out += `<span class="tok-number">${escapeHtml(token)}</span>`;
    } else if (KEYWORD_SET.has(token)) {
      out += `<span class="tok-keyword">${escapeHtml(token)}</span>`;
    } else {
      out += escapeHtml(token);
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < src.length) {
    out += escapeHtml(src.slice(lastIndex));
  }
  return out;
}

export function getSuggestedFilename(lang, index = 0) {
  const clean = String(lang || '').trim().toLowerCase();
  const ext = CODE_EXTENSION_MAP[clean] || 'txt';
  if (ext === 'html') return index === 0 ? 'index.html' : `page-${index + 1}.html`;
  if (ext === 'css') return 'styles.css';
  return `conversa-snippet-${index + 1}.${ext}`;
}

function formatInlineMarkdown(escapedLine) {
  let out = escapedLine;
  // Inline code placeholders first so inline formatting doesn't touch code
  const inlineCodes = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="md-inline-code">${code}</code>`);
    return `@@INLINE_CODE_${idx}@@`;
  });

  // Safe links [label](https://...)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => (
    `<a href="${url}" target="_blank" rel="noopener noreferrer" class="md-link">${label}</a>`
  ));

  // Bare URLs (not inside href="...")
  out = out.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (_, prefix, url) => (
    `${prefix}<a href="${url}" target="_blank" rel="noopener noreferrer" class="md-link">${url}</a>`
  ));

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  out = out.replace(/@@INLINE_CODE_(\d+)@@/g, (_, idx) => inlineCodes[Number(idx)] || '');
  return out;
}

function renderTableBlock(lines) {
  const rows = lines.map((line) =>
    line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => formatInlineMarkdown(escapeHtml(cell.trim())))
  );
  if (rows.length < 2) return '';
  const header = rows[0];
  const bodyRows = rows.slice(2);
  return `
    <div class="md-table-wrap">
      <table class="md-table">
        <thead><tr>${header.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>
          ${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/**
 * Safely converts AI Markdown output into structured HTML with syntax-highlighted fenced
 * code cards (Copy Code + Download Code actions). Never passes unescaped raw HTML.
 */
export function renderMarkdownHtml(rawText, messageId = 'msg') {
  const source = String(rawText || '').replace(/\r\n/g, '\n');
  const codeBlocks = [];

  const withPlaceholders = source.replace(/```([a-zA-Z0-9_+#.-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cleanLang = (lang || 'text').trim();
    const trimmedCode = code.replace(/\n$/, '');
    const fileName = getSuggestedFilename(cleanLang, idx);
    const blockId = `${messageId}_code_${idx}`;

    codeBlocks.push(`
      <div class="conversa-code-card" data-code-block="${escapeHtml(blockId)}">
        <div class="conversa-code-header">
          <span class="conversa-code-lang">${icon('code')} ${escapeHtml(cleanLang || 'code')}</span>
          <div class="conversa-code-actions">
            <button
              type="button"
              class="code-action-btn"
              data-copy-code="${escapeHtml(blockId)}"
              aria-label="Copy code"
            >
              ${icon('copy')} <span>Copy</span>
            </button>
            <button
              type="button"
              class="code-action-btn"
              data-download-code="${escapeHtml(blockId)}"
              data-code-filename="${escapeHtml(fileName)}"
              aria-label="Download ${escapeHtml(fileName)}"
            >
              ${icon('download')} <span>${escapeHtml(fileName)}</span>
            </button>
          </div>
        </div>
        <pre class="conversa-code-pre"><code>${highlightCodeLineSafe(trimmedCode)}</code></pre>
        <textarea class="sr-only" data-raw-code="${escapeHtml(blockId)}" aria-hidden="true">${escapeHtml(trimmedCode)}</textarea>
      </div>
    `);
    return `\n@@CODE_BLOCK_${idx}@@\n`;
  });

  const lines = withPlaceholders.split('\n');
  const htmlParts = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const codeMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
    if (codeMatch) {
      htmlParts.push(codeBlocks[Number(codeMatch[1])] || '');
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|?\s*[-:| ]+\s*\|/.test(lines[i + 1].trim())) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      htmlParts.push(renderTableBlock(tableLines));
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length + 1, 5);
      htmlParts.push(`<h${level} class="md-heading md-h${headingMatch[1].length}">${formatInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(formatInlineMarkdown(escapeHtml(lines[i].trim().replace(/^>\s?/, ''))));
        i += 1;
      }
      htmlParts.push(`<blockquote class="md-blockquote">${quoteLines.join('<br />')}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*[-*•]\s+/, '')))}</li>`);
        i += 1;
      }
      htmlParts.push(`<ul class="md-list">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*\d+\.\s+/, '')))}</li>`);
        i += 1;
      }
      htmlParts.push(`<ol class="md-list md-ordered">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (stop cleanly at block boundaries)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^@@CODE_BLOCK_\d+@@$/.test(lines[i].trim()) &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('|')
    ) {
      paraLines.push(formatInlineMarkdown(escapeHtml(lines[i].trim())));
      i += 1;
    }
    if (paraLines.length > 0) {
      htmlParts.push(`<p class="md-para">${paraLines.join('<br />')}</p>`);
    }
  }

  return htmlParts.join('');
}
