import { expandTemplate, templateVariables } from './invoke-panel';

describe('resource URI templates (RFC 6570)', () => {
  it('lists the variables of a template', () => {
    expect(templateVariables('bikes://{bike_id}/summary')).toEqual(['bike_id']);
    expect(templateVariables('fuel://{bike_id}/records{?from,to}')).toEqual([
      'bike_id',
      'from',
      'to',
    ]);
    expect(templateVariables('docs://{+path}{#section}')).toEqual(['path', 'section']);
    expect(templateVariables('static://bikes')).toEqual([]);
  });

  it('expands simple expressions with percent-encoding', () => {
    expect(expandTemplate('bikes://{bike_id}/summary', { bike_id: '7' })).toBe('bikes://7/summary');
    expect(expandTemplate('notes://{title}', { title: 'oil change/2026' })).toBe(
      'notes://oil%20change%2F2026',
    );
  });

  it('keeps reserved characters for + and # expressions', () => {
    expect(expandTemplate('docs://{+path}', { path: 'guides/setup.md' })).toBe(
      'docs://guides/setup.md',
    );
    expect(expandTemplate('docs://readme{#section}', { section: 'install' })).toBe(
      'docs://readme#install',
    );
  });

  it('expands query expressions and drops missing values', () => {
    expect(
      expandTemplate('fuel://{bike_id}/records{?from,to}', { bike_id: '7', from: '2026-01-01' }),
    ).toBe('fuel://7/records?from=2026-01-01');
    expect(expandTemplate('fuel://{bike_id}/records{?from,to}', { bike_id: '7' })).toBe(
      'fuel://7/records',
    );
    expect(expandTemplate('x://a{?q}{&page}', { q: 'a b', page: '2' })).toBe(
      'x://a?q=a%20b&page=2',
    );
  });

  it('expands path-segment and label expressions', () => {
    expect(expandTemplate('files://root{/dir}', { dir: 'logs' })).toBe('files://root/logs');
    expect(expandTemplate('files://report{.ext}', { ext: 'csv' })).toBe('files://report.csv');
    expect(expandTemplate('files://root{/dir}', {})).toBe('files://root');
  });
});
