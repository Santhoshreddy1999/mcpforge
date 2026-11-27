import { checkManifestText, manifestMarkers } from './manifest-validation';

const MANIFEST = `apiVersion: mcpforge.dev/v1
kind: MCPServer
metadata:
  name: bike-manager
  displayName: Bike Manager
  version: 0.1.0
runtime:
  language: python
integrations:
  - id: bikes_api
    name: Bikes API
    type: rest
    baseUrl: https://bikes.example.com/api
tools:
  - name: list_bikes
    description: List all bikes with make, model and odometer.
    input:
      type: object
      properties: {}
    handler:
      type: http
      integration: bikes_api
      method: GET
      path: /bikes
`;

describe('manifest validation', () => {
  it('accepts a valid manifest', () => {
    const check = checkManifestText(MANIFEST, 'yaml');
    expect(check.parseError).toBeNull();
    expect(check.problems).toEqual([]);
    expect(check.manifest?.metadata.name).toBe('bike-manager');
  });

  it('accepts the same manifest as JSON', () => {
    const json = JSON.stringify(checkManifestText(MANIFEST, 'yaml').manifest);
    expect(checkManifestText(json, 'json').problems).toEqual([]);
  });

  it('points schema problems at the offending line', () => {
    const text = MANIFEST.replace('name: list_bikes', 'name: List Bikes').replace(
      '    description: List all',
      '    descriptoin: List all',
    );
    const check = checkManifestText(text, 'yaml');

    expect(check.problems.map((p) => p.path)).toEqual(
      expect.arrayContaining(['tools[0].name', 'tools[0].description']),
    );
    const markers = manifestMarkers(text, check);
    const nameMarker = markers.find((m) => m.message.includes('(tools[0].name)'));
    expect(nameMarker?.startLine).toBe(
      text.split('\n').findIndex((l) => l.includes('name: List Bikes')) + 1,
    );
    expect(markers.every((m) => m.source === 'schema')).toBe(true);
  });

  it('reports YAML syntax errors with a position instead of validating', () => {
    const check = checkManifestText('metadata:\n  name: [unclosed\n', 'yaml');
    expect(check.manifest).toBeNull();
    expect(check.parseError?.line).toBeGreaterThan(0);
    const markers = manifestMarkers('', check);
    expect(markers).toHaveLength(1);
    expect(markers[0].source).toBe('parser');
  });

  it('adds backend lint issues located by path', () => {
    const check = checkManifestText(MANIFEST, 'yaml');
    const markers = manifestMarkers(MANIFEST, check, [
      {
        severity: 'warning',
        code: 'tool.output.missing',
        message: 'Declare an output schema',
        path: 'tools[0]',
        hint: 'Clients render typed results',
      },
    ]);
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ severity: 'warning', source: 'lint', startLine: 15 });
    expect(markers[0].message).toBe(
      'Declare an output schema — Clients render typed results [tool.output.missing]',
    );
  });

  it('rejects empty documents', () => {
    expect(checkManifestText('   ', 'yaml').parseError?.message).toBe('The document is empty.');
  });
});
