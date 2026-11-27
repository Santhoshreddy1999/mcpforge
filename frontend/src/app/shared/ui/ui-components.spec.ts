import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { MarkdownComponent } from '../markdown/markdown';
import { EmptyStateComponent, ErrorStateComponent } from './states';

@Component({
  imports: [ErrorStateComponent],
  template: `<mf-error-state [error]="error()" (retry)="retries = retries + 1" />`,
})
class ErrorHost {
  readonly error = signal<unknown>(null);
  retries = 0;
}

@Component({
  imports: [EmptyStateComponent],
  template: `<mf-empty-state
    icon="folder-kanban"
    title="No projects yet"
    description="Create your first MCP server."
  >
    <button type="button" id="primary">New project</button>
  </mf-empty-state>`,
})
class EmptyHost {}

@Component({
  imports: [MarkdownComponent],
  template: `<mf-markdown [source]="source()" />`,
})
class MarkdownHost {
  readonly source = signal('');
}

describe('ErrorStateComponent', () => {
  it('shows the problem title, detail, code and field errors, and offers a retry', async () => {
    const fixture = TestBed.createComponent(ErrorHost);
    fixture.componentInstance.error.set(
      ApiError.fromHttpError(
        new HttpErrorResponse({
          status: 422,
          error: {
            title: 'Manifest is invalid',
            code: 'validation_failed',
            detail: 'Fix the highlighted fields.',
            errors: [{ field: 'tools[0].name', message: 'must be snake_case' }],
          },
        }),
      ),
    );
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;

    expect(root.textContent).toContain('Manifest is invalid');
    expect(root.textContent).toContain('Fix the highlighted fields.');
    expect(root.textContent).toContain('validation_failed');
    expect(root.textContent).toContain('must be snake_case');

    [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!.click();
    expect(fixture.componentInstance.retries).toBe(1);
  });

  it('explains network failures', async () => {
    const fixture = TestBed.createComponent(ErrorHost);
    fixture.componentInstance.error.set(
      ApiError.fromHttpError(new HttpErrorResponse({ status: 0 })),
    );
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Can’t reach the MCPForge API');
  });
});

describe('EmptyStateComponent', () => {
  it('renders the explanation and the projected primary action', async () => {
    const fixture = TestBed.createComponent(EmptyHost);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('No projects yet');
    expect(root.textContent).toContain('Create your first MCP server.');
    expect(root.querySelector('#primary')).not.toBeNull();
  });
});

describe('MarkdownComponent', () => {
  it('renders markdown and strips scripts, event handlers and javascript: links', async () => {
    const fixture = TestBed.createComponent(MarkdownHost);
    fixture.componentInstance.source.set(
      [
        '## Fuel tools',
        '',
        'Use **add_fuel_entry** after each refuel. [Docs](https://example.com/docs)',
        '',
        '<script>window.__pwned = true</script>',
        '<img src="x" onerror="window.__pwned = true">',
        '[click](javascript:alert(1))',
        '',
        '```sql',
        'SELECT * FROM fuel_records WHERE bike_id = :bike_id',
        '```',
      ].join('\n'),
    );
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;

    expect(root.querySelector('h2')?.textContent).toBe('Fuel tools');
    expect(root.querySelector('strong')?.textContent).toBe('add_fuel_entry');
    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('img')?.hasAttribute('onerror')).toBe(false);
    const links = [...root.querySelectorAll('a')];
    expect(links.find((a) => a.textContent === 'Docs')?.getAttribute('rel')).toBe(
      'noopener noreferrer',
    );
    expect(links.some((a) => a.getAttribute('href')?.startsWith('javascript:'))).toBe(false);
    expect(root.querySelector('pre code')?.textContent).toContain('SELECT * FROM fuel_records');
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });
});
