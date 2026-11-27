import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '../../core/api/api-base';
import type { ServerVersion, VersionStatus } from '../../core/models/api';
import { CreateDeploymentComponent, type CreateDeploymentData } from './create-deployment';

function version(n: number, status: VersionStatus): ServerVersion {
  return {
    id: `v-${n}`,
    projectId: 'p-1',
    versionNumber: n,
    semver: `0.1.${n}`,
    language: 'python',
    manifestHash: `sha256:${n}`,
    status,
    toolCount: 6,
    fileCount: 30,
    artifactSize: 40_000,
    excludedTools: [],
    lintSummary: { errors: 0, warnings: 1 },
    createdAt: '2026-11-20T10:00:00Z',
    ...(status === 'APPROVED'
      ? { approvedAt: '2026-11-21T10:00:00Z', approvedBy: { id: 'u-1', displayName: 'Ada' } }
      : {}),
  };
}

describe('CreateDeploymentComponent', () => {
  let fixture: ComponentFixture<CreateDeploymentComponent>;
  let httpMock: HttpTestingController;
  let close: ReturnType<typeof vi.fn>;

  async function open(data: CreateDeploymentData, versions: ServerVersion[]): Promise<HTMLElement> {
    close = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: { close } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CreateDeploymentComponent);
    TestBed.tick();
    httpMock.expectOne('/api/v1/projects/p-1/versions').flush(versions);
    httpMock
      .expectOne('/api/v1/projects/p-1/environments')
      .flush([{ name: 'development' }, { name: 'production' }]);
    await fixture.whenStable();
    return fixture.nativeElement;
  }

  afterEach(() => httpMock.verify());

  function options(root: HTMLElement, testId: string): string[] {
    return [...root.querySelectorAll<HTMLOptionElement>(`[data-testid="${testId}"] option`)]
      .filter((o) => o.value)
      .map((o) => o.textContent!.trim());
  }

  it('offers only approved versions, newest first, and says how many are hidden', async () => {
    const root = await open({ projectId: 'p-1', lockProject: true }, [
      version(1, 'APPROVED'),
      version(2, 'REJECTED'),
      version(3, 'APPROVED'),
      version(4, 'GENERATED'),
    ]);

    const offered = options(root, 'deploy-version');
    expect(offered).toHaveLength(2);
    expect(offered[0]).toContain('v0.1.3');
    expect(offered[1]).toContain('v0.1.1');
    expect(root.textContent).toContain('2 pending or rejected versions are hidden');
    expect(root.querySelector('[data-testid="deploy-project"]')).toBeNull();
  });

  it('explains approval and blocks deploying when nothing is approved', async () => {
    const root = await open({ projectId: 'p-1', lockProject: true }, [version(1, 'GENERATED')]);

    expect(root.querySelector('[data-testid="no-approved-versions"]')?.textContent).toContain(
      '1 version waiting for review',
    );
    expect(root.querySelector<HTMLButtonElement>('[data-testid="confirm-deploy"]')!.disabled).toBe(
      true,
    );
  });

  it('creates a managed Docker deployment for production by default', async () => {
    const root = await open({ projectId: 'p-1', lockProject: true, versionId: 'v-1' }, [
      version(1, 'APPROVED'),
      version(3, 'APPROVED'),
    ]);
    expect(
      root.querySelector<HTMLSelectElement>('[data-testid="deploy-environment"] select')?.value,
    ).toBe('production');

    root.querySelector<HTMLButtonElement>('[data-testid="confirm-deploy"]')!.click();
    const req = httpMock.expectOne('/api/v1/projects/p-1/deployments');
    expect(req.request.body).toEqual({
      versionId: 'v-1',
      target: 'docker',
      environment: 'production',
    });
    const created = {
      id: 'd-1',
      status: 'PENDING',
      target: 'docker',
      environment: 'production',
      version: { id: 'v-1', versionNumber: 1, semver: '0.1.1' },
    };
    req.flush(created);

    expect(close).toHaveBeenCalledWith(created);
  });

  it('lists the secrets an environment is missing', async () => {
    const root = await open({ projectId: 'p-1', lockProject: true }, [version(3, 'APPROVED')]);

    root.querySelector<HTMLButtonElement>('[data-testid="confirm-deploy"]')!.click();
    httpMock
      .expectOne('/api/v1/projects/p-1/deployments')
      .flush(
        { title: 'Missing credentials', code: 'missing_credentials', missing: ['BIKES_DB_DSN'] },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    await fixture.whenStable();

    expect(root.querySelector('[data-testid="deploy-missing-credentials"]')?.textContent).toContain(
      'BIKES_DB_DSN',
    );
    expect(close).not.toHaveBeenCalled();
  });
});
