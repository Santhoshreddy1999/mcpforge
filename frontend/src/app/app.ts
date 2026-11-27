import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeService } from './core/theme/theme.service';
import { ToastHostComponent } from './shared/ui/toast-host';

@Component({
  selector: 'mf-root',
  imports: [RouterOutlet, ToastHostComponent],
  template: `
    <router-outlet />
    <mf-toast-host />
  `,
})
export class App {
  constructor() {
    inject(ThemeService);
  }
}
