import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ParamBuilderComponent } from './param-builder';
import { fieldsToObjectSchema, type FieldModel } from './schema-fields';
import { SchemaFormComponent } from './schema-form.component';
import type { JsonSchema } from './validator';

const ADD_FUEL: JsonSchema = {
  type: 'object',
  properties: {
    bike_id: { type: 'integer', minimum: 1, description: 'The bike to refuel' },
    filled_at: { type: 'string', format: 'date' },
    litres: { type: 'number', exclusiveMinimum: 0 },
    fuel: { type: 'string', enum: ['petrol', 'diesel'] },
    full_tank: { type: 'boolean' },
  },
  required: ['bike_id', 'filled_at', 'litres'],
};

@Component({
  imports: [SchemaFormComponent],
  template: `<mf-schema-form [schema]="schema" [(value)]="value" [showErrors]="showErrors()" />`,
})
class SchemaFormHost {
  readonly schema = ADD_FUEL;
  readonly value = signal<Record<string, unknown>>({});
  readonly showErrors = signal(false);
}

@Component({
  imports: [ParamBuilderComponent],
  template: `<mf-param-builder [(fields)]="fields" />`,
})
class ParamBuilderHost {
  readonly fields = signal<FieldModel[]>([]);
}

function control<T extends HTMLElement>(root: HTMLElement, label: string): T {
  const labelEl = [...root.querySelectorAll('label')].find((l) =>
    l.textContent?.trim().startsWith(label),
  );
  if (!labelEl) throw new Error(`No label "${label}"`);
  return root.querySelector<T>(`#${labelEl.htmlFor}`)!;
}

function type(el: HTMLInputElement | HTMLSelectElement, value: string, event = 'input'): void {
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
}

describe('SchemaFormComponent', () => {
  let fixture: ComponentFixture<SchemaFormHost>;
  let root: HTMLElement;

  beforeEach(async () => {
    fixture = TestBed.createComponent(SchemaFormHost);
    root = fixture.nativeElement;
    await fixture.whenStable();
  });

  it('renders a typed control per parameter, marking required ones', () => {
    expect(control<HTMLInputElement>(root, 'bike_id').getAttribute('inputmode')).toBe('numeric');
    expect(control<HTMLInputElement>(root, 'filled_at').type).toBe('date');
    expect(control<HTMLSelectElement>(root, 'fuel').tagName).toBe('SELECT');
    expect(root.textContent).toContain('The bike to refuel');
    expect(
      [...root.querySelectorAll('label')].filter((l) => l.textContent?.includes('*')).length,
    ).toBe(3);
  });

  it('writes typed values into the arguments object', async () => {
    type(control(root, 'bike_id'), '7');
    type(control(root, 'filled_at'), '2026-11-27');
    type(control(root, 'litres'), '12.5');
    type(control<HTMLSelectElement>(root, 'fuel'), '1', 'change');
    await fixture.whenStable();

    expect(fixture.componentInstance.value()).toEqual({
      bike_id: 7,
      filled_at: '2026-11-27',
      litres: 12.5,
      fuel: 'diesel',
    });
  });

  it('shows validation errors once requested', async () => {
    type(control(root, 'bike_id'), '0');
    await fixture.whenStable();
    expect(root.textContent).not.toContain('Must be ≥ 1.');

    fixture.componentInstance.showErrors.set(true);
    await fixture.whenStable();
    expect(root.textContent).toContain('Must be ≥ 1.');
    expect(root.textContent).toContain('filled_at is required.');
    expect(control(root, 'bike_id').getAttribute('aria-invalid')).toBe('true');
  });

  it('rejects fractional input for integers without losing the text', async () => {
    const input = control<HTMLInputElement>(root, 'bike_id');
    type(input, '2.5');
    await fixture.whenStable();
    expect(root.textContent).toContain('Enter a whole number.');
    expect(fixture.componentInstance.value()['bike_id']).toBeUndefined();
  });
});

describe('ParamBuilderComponent', () => {
  let fixture: ComponentFixture<ParamBuilderHost>;
  let root: HTMLElement;

  beforeEach(async () => {
    fixture = TestBed.createComponent(ParamBuilderHost);
    root = fixture.nativeElement;
    await fixture.whenStable();
  });

  async function addParameter(kind: string): Promise<void> {
    const trigger = [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add parameter'),
    )!;
    trigger.click();
    await fixture.whenStable();
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
      b.textContent?.trim().startsWith(kind),
    );
    if (!item) throw new Error(`No menu item ${kind}`);
    item.click();
    await fixture.whenStable();
  }

  function nameInput(index: number): HTMLInputElement {
    return root.querySelector(`[aria-label="Parameter ${index} name"]`)!;
  }

  it('explains the empty state', () => {
    expect(root.textContent).toContain('No parameters yet.');
  });

  it('builds String, Enum and Date parameters into an input schema', async () => {
    await addParameter('String');
    type(nameInput(1), 'station');
    await addParameter('Enum');
    type(nameInput(2), 'fuel');
    await fixture.whenStable();
    const enumInput = root.querySelector<HTMLInputElement>(
      '[aria-label="Add allowed value for fuel"]',
    )!;
    enumInput.value = 'petrol, diesel';
    enumInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await addParameter('Date');
    type(nameInput(3), 'filled_at');
    root.querySelector<HTMLInputElement>('[aria-label="Parameter 3 required"]')!.click();
    await fixture.whenStable();

    expect(fieldsToObjectSchema(fixture.componentInstance.fields())).toEqual({
      type: 'object',
      properties: {
        station: { type: 'string' },
        fuel: { type: 'string', enum: ['petrol', 'diesel'] },
        filled_at: { type: 'string', format: 'date' },
      },
      required: ['filled_at'],
      additionalProperties: false,
    });
    expect(root.textContent).toContain('format: date');
  });

  it('changes a parameter’s type in place', async () => {
    await addParameter('String');
    type(nameInput(1), 'count');
    await fixture.whenStable();
    type(
      root.querySelector<HTMLSelectElement>('[aria-label="Parameter 1 type"]')!,
      'integer',
      'change',
    );
    await fixture.whenStable();
    expect(fixture.componentInstance.fields()[0]).toMatchObject({ name: 'count', kind: 'integer' });
  });

  it('removes parameters', async () => {
    await addParameter('String');
    type(nameInput(1), 'station');
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Remove parameter station"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.fields()).toEqual([]);
  });
});
