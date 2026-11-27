import { Component, input } from '@angular/core';

@Component({
  selector: 'mf-spinner',
  host: { role: 'status', class: 'inline-flex', '[attr.aria-label]': 'label()' },
  template: `
    <svg class="size-full animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.2" stroke-width="2.5" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
      />
    </svg>
  `,
})
export class SpinnerComponent {
  readonly label = input('Loading');
}
