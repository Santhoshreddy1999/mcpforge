import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  Router,
  UrlTree,
  provideRouter,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
} from '@angular/router';
import { safeReturnUrl } from '../features/auth/login.page';
import { authGuard, guestGuard } from './auth/auth.guards';
import { SessionService } from './auth/session.service';
import { ToastService } from './notify/toast.service';
import { ThemeService } from './theme/theme.service';

describe('route guards', () => {
  let authenticated = false;

  beforeEach(() => {
    authenticated = false;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    vi.spyOn(TestBed.inject(SessionService), 'isAuthenticated').mockImplementation(
      () => authenticated,
    );
  });

  function run(guard: typeof authGuard, url: string): boolean | UrlTree {
    return TestBed.runInInjectionContext(() =>
      guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    ) as boolean | UrlTree;
  }

  it('sends signed-out users to the login page with a return URL', () => {
    const result = run(authGuard, '/projects/p-1/builder/tools');
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe(
      '/login?returnUrl=%2Fprojects%2Fp-1%2Fbuilder%2Ftools',
    );
  });

  it('lets signed-in users through and keeps them off the login page', () => {
    authenticated = true;
    expect(run(authGuard, '/overview')).toBe(true);
    expect(TestBed.inject(Router).serializeUrl(run(guestGuard, '/login') as UrlTree)).toBe(
      '/overview',
    );
  });

  it('only follows same-app return URLs', () => {
    expect(safeReturnUrl('/deployments?status=RUNNING')).toBe('/deployments?status=RUNNING');
    expect(safeReturnUrl('https://evil.example.com')).toBe('/overview');
    expect(safeReturnUrl('//evil.example.com')).toBe('/overview');
    expect(safeReturnUrl('/login?returnUrl=/x')).toBe('/overview');
    expect(safeReturnUrl(null)).toBe('/overview');
  });
});

describe('ToastService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('auto-dismisses, pauses on hover and keeps at most five', () => {
    const toast = TestBed.inject(ToastService);
    const id = toast.success('Saved', 'Tool list_bikes updated');
    expect(toast.toasts()).toHaveLength(1);

    toast.pause(id);
    vi.advanceTimersByTime(10_000);
    expect(toast.toasts()).toHaveLength(1);
    toast.resume(id);
    vi.advanceTimersByTime(4_500);
    expect(toast.toasts()).toHaveLength(0);

    for (let i = 0; i < 7; i++) toast.info(`Toast ${i}`);
    expect(toast.toasts().map((t) => t.title)).toEqual([
      'Toast 2',
      'Toast 3',
      'Toast 4',
      'Toast 5',
      'Toast 6',
    ]);
  });
});

describe('ThemeService', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to dark and persists the chosen theme', () => {
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    expect(theme.resolved()).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    theme.toggle();
    TestBed.tick();
    expect(theme.preference()).toBe('light');
    expect(localStorage.getItem('mcpforge.theme')).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('restores a stored preference and follows the system when asked', () => {
    localStorage.setItem('mcpforge.theme', 'system');
    const theme = TestBed.inject(ThemeService);
    expect(theme.preference()).toBe('system');
    expect(theme.resolved()).toBe('dark');
  });
});
