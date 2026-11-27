import { Component, inject } from '@angular/core';
import { ThemeService } from '../../core/theme/theme.service';
import { IconButtonComponent } from '../../shared/ui/icon-button';
import { IconComponent } from '../../shared/ui/icon/icon';
import type { IconName } from '../../shared/ui/icon/icons';

interface Point {
  icon: IconName;
  title: string;
  text: string;
}

@Component({
  selector: 'mf-auth-layout',
  imports: [IconComponent, IconButtonComponent],
  host: { class: 'grid min-h-dvh bg-canvas lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]' },
  template: `
    <section
      class="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12"
    >
      <div class="pointer-events-none absolute inset-0 opacity-70" aria-hidden="true">
        <div
          class="absolute -top-40 -left-32 size-[34rem] rounded-full bg-violet-600/20 blur-3xl"
        ></div>
        <div
          class="absolute -right-24 bottom-0 size-[28rem] rounded-full bg-indigo-500/10 blur-3xl"
        ></div>
        <div class="mf-grid-bg absolute inset-0"></div>
      </div>
      <div class="relative flex items-center gap-2.5">
        <span
          class="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 text-white"
        >
          <mf-icon name="anvil" class="size-4" [strokeWidth]="2" />
        </span>
        <span class="text-base font-semibold tracking-tight text-fg">MCPForge</span>
      </div>
      <div class="relative max-w-md">
        <h2 class="text-3xl font-semibold tracking-tight text-balance text-fg">
          Design, run and ship MCP servers your AI clients can trust.
        </h2>
        <p class="mt-3 text-sm leading-relaxed text-fg-muted">
          The Model Context Protocol lets assistants like Claude, Cursor and VS Code call your
          tools. MCPForge turns your APIs and databases into a reviewed, tested MCP server — without
          hand-writing the plumbing.
        </p>
        <ul class="mt-8 space-y-4">
          @for (point of points; track point.title) {
            <li class="flex gap-3">
              <span
                class="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-line bg-elevated text-accent-text"
              >
                <mf-icon [name]="point.icon" class="size-3.5" />
              </span>
              <div>
                <p class="text-[13px] font-medium text-fg">{{ point.title }}</p>
                <p class="text-[13px] leading-relaxed text-fg-muted">{{ point.text }}</p>
              </div>
            </li>
          }
        </ul>
      </div>
      <p class="relative text-xs text-fg-subtle">
        Self-hosted · Your credentials never leave your infrastructure.
      </p>
    </section>

    <section class="relative flex flex-col items-center justify-center px-5 py-12 sm:px-8">
      <button
        mfIconButton
        type="button"
        class="absolute top-4 right-4"
        [icon]="theme.resolved() === 'dark' ? 'sun' : 'moon'"
        [label]="theme.resolved() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'"
        (click)="theme.toggle()"
      ></button>
      <div class="w-full max-w-sm animate-fade-in">
        <div class="mb-8 flex items-center gap-2.5 lg:hidden">
          <span
            class="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 text-white"
          >
            <mf-icon name="anvil" class="size-4" [strokeWidth]="2" />
          </span>
          <span class="text-base font-semibold tracking-tight text-fg">MCPForge</span>
        </div>
        <ng-content />
      </div>
    </section>
  `,
})
export class AuthLayoutComponent {
  protected readonly theme = inject(ThemeService);
  protected readonly points: Point[] = [
    {
      icon: 'blocks',
      title: 'Visual builder',
      text: 'Tools, resources and prompts with JSON Schema built for you.',
    },
    {
      icon: 'shield-check',
      title: 'Safe by default',
      text: 'Write operations need approval; databases start read-only.',
    },
    {
      icon: 'flask-conical',
      title: 'Test before you ship',
      text: 'Run the server in a sandbox and inspect every MCP message.',
    },
  ];
}
