import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import type { Member, OrgRole, Organization, User, UUID } from '../models/api';
import { ApiService, enc } from './api-base';
import { silent } from './http-context';

@Injectable({ providedIn: 'root' })
export class UsersApi extends ApiService {
  updateMe(displayName: string): Observable<User> {
    return this.http.patch<User>(this.url('/users/me'), { displayName });
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http.post<void>(
      this.url('/users/me/password'),
      { currentPassword, newPassword },
      { context: silent() },
    );
  }
}

@Injectable({ providedIn: 'root' })
export class OrganizationsApi extends ApiService {
  list(): Observable<Organization[]> {
    return this.http.get<Organization[]>(this.url('/organizations'));
  }

  get(orgId: UUID): Observable<Organization> {
    return this.http.get<Organization>(this.url(`/organizations/${enc(orgId)}`));
  }

  update(orgId: UUID, name: string): Observable<Organization> {
    return this.http.patch<Organization>(this.url(`/organizations/${enc(orgId)}`), { name });
  }

  members(orgId: UUID): Observable<Member[]> {
    return this.http.get<Member[]>(this.url(`/organizations/${enc(orgId)}/members`));
  }

  addMember(orgId: UUID, email: string, role: OrgRole): Observable<Member> {
    return this.http.post<Member>(
      this.url(`/organizations/${enc(orgId)}/members`),
      { email, role },
      { context: silent() },
    );
  }

  updateMember(orgId: UUID, userId: UUID, role: OrgRole): Observable<Member> {
    return this.http.patch<Member>(
      this.url(`/organizations/${enc(orgId)}/members/${enc(userId)}`),
      { role },
    );
  }

  removeMember(orgId: UUID, userId: UUID): Observable<void> {
    return this.http.delete<void>(this.url(`/organizations/${enc(orgId)}/members/${enc(userId)}`));
  }
}
