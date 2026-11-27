import { Injectable, computed, inject, signal } from '@angular/core';
import { SessionService } from '../auth/session.service';
import type { Membership } from '../models/api';
import { readStored, writeStored } from '../util/storage';

const ORG_KEY = 'mcpforge.organizationId';

@Injectable({ providedIn: 'root' })
export class OrgContextService {
  private readonly session = inject(SessionService);
  private readonly selectedId = signal<string | null>(readStored(ORG_KEY));

  readonly memberships = this.session.memberships;

  readonly current = computed<Membership | null>(() => {
    const list = this.memberships();
    return list.find((m) => m.organizationId === this.selectedId()) ?? list[0] ?? null;
  });

  readonly currentId = computed(() => this.current()?.organizationId ?? null);

  readonly isOrgAdmin = computed(() => {
    const role = this.current()?.role;
    return role === 'OWNER' || role === 'ADMIN';
  });

  select(organizationId: string): void {
    this.selectedId.set(organizationId);
    writeStored(ORG_KEY, organizationId);
  }
}
