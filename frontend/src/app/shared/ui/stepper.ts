import { Component, input, output } from '@angular/core';
import { IconComponent } from './icon/icon';

export interface StepItem {
  id: string;
  label: string;
  description?: string;
}

/** Progress indicator for multi-step flows. Completed steps are clickable. */
@Component({
  selector: 'mf-stepper',
  imports: [IconComponent],
  host: { class: 'block' },
  template: `
    <ol class="flex gap-2 overflow-x-auto lg:flex-col lg:gap-0" aria-label="Progress">
      @for (step of steps(); track step.id; let i = $index; let last = $last) {
        @let state = i < current() ? 'done' : i === current() ? 'current' : 'todo';
        <li [class]="last ? 'relative flex shrink-0' : 'relative flex shrink-0 lg:pb-6'">
          @if (!last) {
            <span
              class="absolute top-7 left-3.5 hidden h-[calc(100%-1.75rem)] w-px lg:block"
              [class]="state === 'done' ? 'bg-accent/60' : 'bg-line'"
            ></span>
          }
          <button
            type="button"
            class="group flex items-start gap-3 rounded-md text-left disabled:cursor-default"
            [disabled]="state === 'todo' || !navigable()"
            [attr.aria-current]="state === 'current' ? 'step' : null"
            (click)="stepClick.emit(i)"
          >
            <span
              class="grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold transition-colors duration-200"
              [class]="
                state === 'done'
                  ? 'border-accent bg-accent text-accent-fg'
                  : state === 'current'
                    ? 'border-accent bg-accent/12 text-accent-text ring-4 ring-accent/10'
                    : 'border-line bg-surface text-fg-subtle'
              "
            >
              @if (state === 'done') {
                <mf-icon name="check" class="size-3.5" [strokeWidth]="2.5" />
              } @else {
                {{ i + 1 }}
              }
            </span>
            <span class="hidden min-w-0 pt-1 sm:block">
              <span
                class="block text-[13px] font-medium"
                [class]="state === 'todo' ? 'text-fg-subtle' : 'text-fg'"
                >{{ step.label }}</span
              >
              @if (step.description) {
                <span class="mt-0.5 hidden text-xs text-fg-subtle lg:block">{{
                  step.description
                }}</span>
              }
            </span>
          </button>
        </li>
      }
    </ol>
  `,
})
export class StepperComponent {
  readonly steps = input.required<StepItem[]>();
  readonly current = input.required<number>();
  readonly navigable = input(true);
  readonly stepClick = output<number>();
}
