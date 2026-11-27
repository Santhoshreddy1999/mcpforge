import { Component, ElementRef, computed, input, model, viewChildren } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: IconName;
  badge?: string | number | null;
  disabled?: boolean;
}

let nextTabsId = 0;

/**
 * ARIA tablist with roving focus. Render panels with `@switch (active())` and give them
 * `role="tabpanel"` + `[attr.aria-labelledby]="tabs.tabId(id)"` when needed.
 */
@Component({
  selector: 'mf-tabs',
  imports: [IconComponent],
  host: { class: 'block' },
  template: `
    <div
      role="tablist"
      [attr.aria-label]="label()"
      [class]="
        variant() === 'pills'
          ? 'inline-flex gap-1 rounded-lg border border-line bg-surface p-1'
          : 'flex gap-1 overflow-x-auto border-b border-line'
      "
      (keydown)="onKeydown($event)"
    >
      @for (tab of tabs(); track tab.id) {
        <button
          #tabButton
          type="button"
          role="tab"
          [id]="tabId(tab.id)"
          [attr.aria-selected]="tab.id === active()"
          [attr.aria-controls]="panelId(tab.id)"
          [tabindex]="tab.id === active() ? 0 : -1"
          [disabled]="tab.disabled"
          [class]="tabClass(tab.id === active())"
          (click)="select(tab.id)"
        >
          @if (tab.icon) {
            <mf-icon [name]="tab.icon" class="size-3.5" />
          }
          <span>{{ tab.label }}</span>
          @if (tab.badge !== undefined && tab.badge !== null && tab.badge !== '') {
            <span class="rounded-xs bg-elevated px-1 text-2xs tabular-nums text-fg-subtle">{{
              tab.badge
            }}</span>
          }
        </button>
      }
    </div>
  `,
})
export class TabsComponent<T extends string = string> {
  readonly tabs = input.required<TabItem<T>[]>();
  readonly active = model.required<T>();
  readonly label = input<string>('Sections');
  readonly variant = input<'underline' | 'pills'>('underline');

  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('tabButton');
  private readonly uid = `mf-tabs-${nextTabsId++}`;
  private readonly enabled = computed(() => this.tabs().filter((t) => !t.disabled));

  tabId(id: string): string {
    return `${this.uid}-tab-${id}`;
  }

  panelId(id: string): string {
    return `${this.uid}-panel-${id}`;
  }

  select(id: T): void {
    this.active.set(id);
  }

  protected tabClass(selected: boolean): string {
    if (this.variant() === 'pills') {
      return `inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 disabled:opacity-40 ${
        selected ? 'bg-elevated text-fg shadow-soft' : 'text-fg-muted hover:text-fg'
      }`;
    }
    return `relative -mb-px inline-flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-40 ${
      selected ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'
    }`;
  }

  protected onKeydown(event: KeyboardEvent): void {
    const tabs = this.enabled();
    const index = tabs.findIndex((t) => t.id === this.active());
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    const target = tabs[next];
    if (!target) return;
    this.select(target.id);
    const all = this.tabs();
    this.buttons()[all.indexOf(target)]?.nativeElement.focus();
  }
}

export interface TabLink {
  label: string;
  link: string | readonly unknown[];
  icon?: IconName;
  exact?: boolean;
  badge?: string | number | null;
}

/** Route-driven tab bar (each tab is a link). */
@Component({
  selector: 'mf-tab-nav',
  imports: [RouterLink, RouterLinkActive, IconComponent],
  host: { class: 'block' },
  template: `
    <nav
      [attr.aria-label]="label()"
      class="flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]"
    >
      @for (tab of links(); track tab.label) {
        <a
          [routerLink]="tab.link"
          routerLinkActive
          [routerLinkActiveOptions]="{ exact: !!tab.exact }"
          ariaCurrentWhenActive="page"
          class="relative -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 text-[13px] font-medium whitespace-nowrap text-fg-muted transition-colors duration-150 hover:text-fg aria-[current=page]:border-accent aria-[current=page]:text-fg"
        >
          @if (tab.icon) {
            <mf-icon [name]="tab.icon" class="size-3.5" />
          }
          {{ tab.label }}
          @if (tab.badge !== undefined && tab.badge !== null && tab.badge !== '') {
            <span class="rounded-xs bg-elevated px-1 text-2xs tabular-nums text-fg-subtle">{{
              tab.badge
            }}</span>
          }
        </a>
      }
    </nav>
  `,
})
export class TabNavComponent {
  readonly links = input.required<TabLink[]>();
  readonly label = input('Sections');
}

export interface SegmentOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
}

/** Compact single-choice toggle (e.g. grid/list, time range, YAML/JSON). */
@Component({
  selector: 'mf-segmented',
  imports: [IconComponent],
  host: { class: 'inline-flex' },
  template: `
    <div
      role="radiogroup"
      [attr.aria-label]="label()"
      class="inline-flex rounded-md border border-line bg-surface p-0.5 shadow-soft"
    >
      @for (option of options(); track option.value) {
        <button
          type="button"
          role="radio"
          [attr.aria-checked]="option.value === value()"
          [attr.aria-label]="iconOnly() ? option.label : null"
          [attr.title]="iconOnly() ? option.label : null"
          [class]="
            'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium transition-colors duration-150 ' +
            (option.value === value()
              ? 'bg-elevated text-fg shadow-soft'
              : 'text-fg-muted hover:text-fg')
          "
          (click)="value.set(option.value)"
        >
          @if (option.icon) {
            <mf-icon [name]="option.icon" class="size-3.5" />
          }
          @if (!iconOnly()) {
            {{ option.label }}
          }
        </button>
      }
    </div>
  `,
})
export class SegmentedComponent<T extends string = string> {
  readonly options = input.required<SegmentOption<T>[]>();
  readonly value = model.required<T>();
  readonly label = input('Options');
  readonly iconOnly = input(false);
}
