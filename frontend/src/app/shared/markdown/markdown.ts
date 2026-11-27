import { Clipboard } from '@angular/cdk/clipboard';
import { Component, computed, inject, input } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import { highlight, type CodeLanguage } from '../ui/code/highlight';

const LANG_ALIASES: Record<string, CodeLanguage> = {
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  python: 'python',
  py: 'python',
  ts: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  javascript: 'javascript',
  toml: 'toml',
  sql: 'sql',
  env: 'env',
  dotenv: 'env',
  dockerfile: 'dockerfile',
  diff: 'diff',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCode(token: Tokens.Code): string {
  const lang = (token.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
  const language = LANG_ALIASES[lang] ?? 'text';
  const body = highlight(token.text, language)
    .map((line) =>
      line
        .map((t) =>
          t.cls ? `<span class="${t.cls}">${escapeHtml(t.text)}</span>` : escapeHtml(t.text),
        )
        .join(''),
    )
    .join('\n');
  return (
    `<div class="mf-md-code">` +
    `<div class="mf-md-code-bar"><span>${escapeHtml(lang || 'text')}</span>` +
    `<button type="button" data-copy-code="true" aria-label="Copy code">Copy</button></div>` +
    `<pre><code>${body}</code></pre></div>`
  );
}

const marked = new Marked({ gfm: true, breaks: false, renderer: { code: renderCode } });

let hooksInstalled = false;
function installHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node instanceof HTMLAnchorElement && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

/** Markdown → sanitized HTML. All output goes through DOMPurify before reaching the DOM. */
export function renderMarkdown(source: string): string {
  installHooks();
  const html = marked.parse(source ?? '', { async: false });
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'iframe'],
    FORBID_ATTR: ['style'],
  });
}

@Component({
  selector: 'mf-markdown',
  host: { class: 'mf-prose block min-w-0', '(click)': 'onClick($event)' },
  template: `<div [innerHTML]="html()"></div>`,
})
export class MarkdownComponent {
  readonly source = input.required<string>();

  private readonly sanitizer = inject(DomSanitizer);
  private readonly clipboard = inject(Clipboard);

  protected readonly html = computed<SafeHtml>(() =>
    // Content is sanitized by DOMPurify in renderMarkdown; Angular's sanitizer would strip the copy buttons.
    this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.source())),
  );

  protected onClick(event: MouseEvent): void {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      'button[data-copy-code]',
    );
    if (!button) return;
    const code = button.closest('.mf-md-code')?.querySelector('code')?.textContent ?? '';
    if (this.clipboard.copy(code)) {
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = 'Copy'), 1500);
    }
  }
}
