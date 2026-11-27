import { Component, computed, input } from '@angular/core';
import { ICONS, type IconName, type IconNode } from './icons';

/**
 * Renders a Lucide icon from the registry in `icons.ts`. Size it with utilities on the host
 * (`class="size-4"`); it defaults to 1em and inherits `currentColor`.
 */
@Component({
  selector: 'mf-icon',
  host: { 'aria-hidden': 'true' },
  template: `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="100%"
      height="100%"
      fill="none"
      stroke="currentColor"
      [attr.stroke-width]="strokeWidth()"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
    >
      @for (el of nodes(); track $index) {
        @let a = el[1];
        @switch (el[0]) {
          @case ('path') {
            <svg:path [attr.d]="a['d']" />
          }
          @case ('circle') {
            <svg:circle [attr.cx]="a['cx']" [attr.cy]="a['cy']" [attr.r]="a['r']" />
          }
          @case ('rect') {
            <svg:rect
              [attr.x]="a['x']"
              [attr.y]="a['y']"
              [attr.width]="a['width']"
              [attr.height]="a['height']"
              [attr.rx]="a['rx']"
              [attr.ry]="a['ry']"
            />
          }
          @case ('line') {
            <svg:line
              [attr.x1]="a['x1']"
              [attr.y1]="a['y1']"
              [attr.x2]="a['x2']"
              [attr.y2]="a['y2']"
            />
          }
          @case ('polyline') {
            <svg:polyline [attr.points]="a['points']" />
          }
          @case ('polygon') {
            <svg:polygon [attr.points]="a['points']" />
          }
          @case ('ellipse') {
            <svg:ellipse
              [attr.cx]="a['cx']"
              [attr.cy]="a['cy']"
              [attr.rx]="a['rx']"
              [attr.ry]="a['ry']"
            />
          }
        }
      }
    </svg>
  `,
})
export class IconComponent {
  readonly name = input.required<IconName>();
  readonly strokeWidth = input<number>(1.75);

  protected readonly nodes = computed<IconNode>(() => ICONS[this.name()] ?? ICONS['circle-dashed']);
}
