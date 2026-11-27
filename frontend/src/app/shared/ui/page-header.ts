import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

export interface Crumb {
  label: string;
  link?: string | readonly unknown[];
}

@Component({
  selector: 'mf-breadcrumbs',
  imports: [RouterLink, IconComponent],
  template: `
    <nav aria-label="Breadcrumb">
      <ol class="flex min-w-0 flex-wrap items-center gap-1 text-xs text-fg-subtle">
        @for (crumb of items(); track $index; let last = $last) {
          <li class="flex min-w-0 items-center gap-1">
            @if (crumb.link && !last) {
              <a [routerLink]="crumb.link" class="truncate transition-colors hover:text-fg">{{
                crumb.label
              }}</a>
            } @else {
              <span
                class="truncate"
                [class.text-fg-muted]="last"
                [attr.aria-current]="last ? 'page' : null"
                >{{ crumb.label }}</span
              >
            }
            @if (!last) {
              <mf-icon name="chevron-right" class="size-3 shrink-0 opacity-60" />
            }
          </li>
        }
      </ol>
    </nav>
  `,
})
export class BreadcrumbsComponent {
  readonly items = input<Crumb[]>([]);
}

/** Page title block. Project actions with `[headerActions]`, extra info below with `[headerMeta]`. */
@Component({
  selector: 'mf-page-header',
  imports: [BreadcrumbsComponent, IconComponent],
  host: { class: 'block' },
  template: `
    @if (breadcrumbs().length) {
      <mf-breadcrumbs [items]="breadcrumbs()" class="mb-3 block" />
    }
    <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div class="flex min-w-0 items-start gap-3">
        @if (icon(); as name) {
          <span
            class="mt-0.5 hidden size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-accent-text shadow-soft sm:grid"
          >
            <mf-icon [name]="name" class="size-4.5" />
          </span>
        }
        <div class="min-w-0">
          <h1 class="truncate text-xl font-semibold tracking-tight text-fg">{{ title() }}</h1>
          @if (description()) {
            <p class="mt-1 max-w-3xl text-[13px] leading-relaxed text-fg-muted">
              {{ description() }}
            </p>
          }
          <ng-content select="[headerMeta]" />
        </div>
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <ng-content select="[headerActions]" />
      </div>
    </div>
  `,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly description = input<string | null>(null);
  readonly icon = input<IconName | null>(null);
  readonly breadcrumbs = input<Crumb[]>([]);
}
