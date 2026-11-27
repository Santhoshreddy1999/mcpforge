import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { Component, input } from '@angular/core';
import { IconComponent } from './icon/icon';
import type { IconName } from './icon/icons';
import { TooltipDirective } from './tooltip';

/** CDK menu primitives styled with `.mf-menu` / `.mf-menu-item`. */
export const MENU_DIRECTIVES = [CdkMenuTrigger, CdkMenu, CdkMenuItem] as const;

export interface MenuAction {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  separatorBefore?: boolean;
  run: () => void;
}

/** Icon trigger + dropdown of actions, typically used for row actions. */
@Component({
  selector: 'mf-menu-button',
  imports: [CdkMenuTrigger, CdkMenu, CdkMenuItem, IconComponent, TooltipDirective],
  template: `
    <button
      type="button"
      [cdkMenuTriggerFor]="menu"
      [attr.aria-label]="label()"
      [mfTooltip]="label()"
      class="inline-flex size-8 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-elevated hover:text-fg aria-expanded:bg-elevated aria-expanded:text-fg"
      (click)="$event.stopPropagation()"
    >
      <mf-icon [name]="icon()" class="size-4" />
    </button>
    <ng-template #menu>
      <div cdkMenu class="mf-menu">
        @for (item of items(); track item.label) {
          @if (item.separatorBefore) {
            <div class="mf-menu-separator" role="separator"></div>
          }
          <button
            cdkMenuItem
            type="button"
            class="mf-menu-item"
            [class.text-danger]="item.danger"
            [cdkMenuItemDisabled]="!!item.disabled"
            [attr.title]="item.disabled ? item.hint : null"
            (cdkMenuItemTriggered)="item.run()"
          >
            @if (item.icon) {
              <mf-icon [name]="item.icon" class="size-3.5" />
            }
            {{ item.label }}
          </button>
        }
      </div>
    </ng-template>
  `,
})
export class MenuButtonComponent {
  readonly items = input.required<MenuAction[]>();
  readonly label = input('More actions');
  readonly icon = input<IconName>('ellipsis');
}
