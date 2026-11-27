import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { IconButtonComponent } from '../shared/ui/icon-button';
import { CommandPaletteService } from './command-palette';
import { SidebarComponent } from './sidebar';
import { TopbarComponent } from './topbar';

@Component({
  selector: 'mf-shell',
  imports: [RouterOutlet, A11yModule, SidebarComponent, TopbarComponent, IconButtonComponent],
  host: {
    class: 'flex min-h-dvh bg-canvas',
    '(document:keydown)': 'onKeydown($event)',
  },
  template: `
    <a
      href="#main"
      class="sr-only z-[100] rounded-md bg-accent px-3 py-2 text-sm text-accent-fg focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      (click)="focusMain($event)"
      >Skip to content</a
    >

    <aside
      class="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-line bg-surface/60 lg:block"
      aria-label="Sidebar"
    >
      <mf-sidebar [url]="url()" (openPalette)="palette.open()" />
    </aside>

    @if (navOpen()) {
      <div
        class="fixed inset-0 z-50 lg:hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        data-testid="nav-drawer"
      >
        <div
          class="mf-backdrop absolute inset-0 animate-fade-in"
          (click)="navOpen.set(false)"
        ></div>
        <aside
          class="absolute inset-y-0 left-0 flex w-[17rem] max-w-[85vw] flex-col border-r border-line bg-surface shadow-pop animate-slide-in-left"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
        >
          <button
            mfIconButton
            icon="x"
            label="Close navigation"
            class="absolute top-3 right-3 z-10"
            type="button"
            (click)="navOpen.set(false)"
          ></button>
          <mf-sidebar
            [url]="url()"
            (navigate)="navOpen.set(false)"
            (openPalette)="navOpen.set(false); palette.open()"
          />
        </aside>
      </div>
    }

    <div class="flex min-w-0 flex-1 flex-col lg:pl-60">
      <mf-topbar (openNav)="navOpen.set(true)" (openPalette)="palette.open()" />
      <main id="main" tabindex="-1" class="min-w-0 flex-1 outline-none">
        <router-outlet />
      </main>
    </div>
  `,
})
export class ShellComponent {
  private readonly router = inject(Router);
  protected readonly palette = inject(CommandPaletteService);
  protected readonly navOpen = signal(false);
  protected readonly url = signal(this.router.url);

  constructor() {
    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((e) => {
        this.url.set(e.urlAfterRedirects);
        this.navOpen.set(false);
      });
  }

  protected onKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.palette.toggle();
    } else if (event.key === 'Escape' && this.navOpen()) {
      this.navOpen.set(false);
    }
  }

  protected focusMain(event: Event): void {
    event.preventDefault();
    document.getElementById('main')?.focus();
  }
}
