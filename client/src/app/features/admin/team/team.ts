import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideChevronRight,
  LucideKeyRound,
  LucideMail,
  LucidePhone,
  LucideShieldCheck,
  LucideTriangleAlert,
  LucideUserPlus,
  LucideUsers,
} from '@lucide/angular';
import { UserService } from '../../../core/services/user.service';
import { PayrollService } from '../../../core/services/payroll.service';
import { AuthService } from '../../../core/services/auth.service';
import { AppUser, Role } from '../../../core/models/user.model';
import { ROLE_LABEL } from '../../../core/nav-config';
import { createListView } from '../../../core/list-view';
import { getInitials } from '../../../core/format-utils';
import { Modal } from '../../../shared/ui/modal';
import { EmptyState, Pagination, SearchBox, SkeletonRows } from '../../../shared/ui/ui';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { apiErrorMessage } from '../../../core/api';
import { toastNotice } from '../../../core/toast-notice';

const ROLE_TONE: Record<Role, string> = {
  ADMIN: 'tone-b',
  CLOSER: 'tone-c',
  JUNIOR_CLOSER: 'tone-d',
  CLIENT: 'tone-f',
  TEAM_LEAD: 'tone-e',
  QA_JUNIOR_CLOSER: 'tone-info',
  QA_CLOSER: 'tone-neutral',
  QA_RETENTION: 'tone-info',
  RETENTION: 'tone-a',
  MANAGER: 'tone-gold',
  RETENTION_MANAGER: 'tone-gold',
  HR: 'tone-info',
  RECEPTIONIST: 'tone-neutral',
};

const ROLE_DOT: Partial<Record<Role, string>> = {
  JUNIOR_CLOSER: '#8aa05a',
  CLOSER: '#7a93a8',
  TEAM_LEAD: '#c9704f',
  RETENTION: 'var(--gold-600)',
  RETENTION_MANAGER: 'var(--gold-500)',
  QA_JUNIOR_CLOSER: 'var(--info-600)',
  QA_CLOSER: 'var(--gray-500)',
  QA_RETENTION: 'var(--info-600)',
  MANAGER: 'var(--gold-500)',
  HR: 'var(--info-600)',
  RECEPTIONIST: 'var(--gray-500)',
  ADMIN: '#c08457',
};

/** Internal staff roster — Junior Closer, Closer, Team Lead, and Admin accounts. Client
 * accounts (pricing, licensed states, carriers) live on the separate Clients page instead;
 * this page has no pricing/coverage editor because none of these roles carry that data. */
@Component({
  selector: 'app-admin-team',
  imports: [
    FormsModule,
    Modal,
    SearchBox,
    Pagination,
    EmptyState,
    SkeletonRows,
    LucideChevronRight,
    LucideUsers,
    LucideUserPlus,
    LucideShieldCheck,
    LucideMail,
    LucidePhone,
    LucideTriangleAlert,
    LucideKeyRound,
  ],
  templateUrl: './team.html',
  styleUrl: './team.css',
})
export class AdminTeam implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly userService = inject(UserService);
  private readonly auth = inject(AuthService);
  private readonly payroll = inject(PayrollService);


  readonly team = signal<AppUser[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  readonly creating = signal(false);
  readonly savingRole = signal(false);
  readonly resettingPassword = signal(false);

  readonly showCreate = signal(false);
  readonly selected = signal<AppUser | null>(null);
  /** Role chosen in the detail modal, pending confirmation. */
  readonly pendingRole = signal<Role | null>(null);
  /** Whether the reset-password form is expanded in the detail modal. */
  readonly showResetPassword = signal(false);

  /** Monthly basic salary (PKR) of the open account; null = not set. Salary is entered here, not on the Salary report. */
  readonly salary = signal<number | null>(null);
  readonly salaryLoaded = signal(false);
  readonly savingSalary = signal(false);
  salaryDraft: number | null = null;

  /** The internal-staff roles this page manages — CLIENT is deliberately excluded, it lives
   * on the Clients page. */
  readonly roles: Role[] = ['JUNIOR_CLOSER', 'CLOSER', 'TEAM_LEAD', 'RETENTION', 'QA_JUNIOR_CLOSER', 'QA_CLOSER', 'QA_RETENTION', 'MANAGER', 'RETENTION_MANAGER', 'HR', 'RECEPTIONIST', 'ADMIN'];
  readonly roleLabel = ROLE_LABEL;
  readonly roleTone = ROLE_TONE;
  readonly getInitials = getInitials;
  readonly roleDot = ROLE_DOT;

  readonly roleGroups: { title: string; roles: Role[] }[] = [
    { title: 'Sales', roles: ['JUNIOR_CLOSER', 'CLOSER'] },
    { title: 'Retention', roles: ['RETENTION', 'RETENTION_MANAGER'] },
    { title: 'Quality', roles: ['QA_JUNIOR_CLOSER', 'QA_CLOSER', 'QA_RETENTION'] },
    { title: 'Leadership', roles: ['TEAM_LEAD', 'MANAGER', 'HR', 'ADMIN'] },
    { title: 'Office', roles: ['RECEPTIONIST'] },
  ];

  name = '';
  email = '';
  password = '';
  role: Role = 'JUNIOR_CLOSER';
  newPassword = '';

  /** HR sees the staff roster and sets salaries; accounts, roles and passwords stay with Admin. */
  readonly isHr = computed(() => this.auth.role() === 'HR');
  readonly currentUserId = computed(() => this.auth.user()?.id ?? null);

  readonly view = createListView<AppUser>({
    source: this.team,
    searchFields: (u) => [u.name, u.email, u.phone],
    statusOf: (u) => u.role,
    sorters: {
      name: (u) => u.name,
      email: (u) => u.email,
      role: (u) => u.role,
    },
    initialSort: { key: 'name', dir: 'asc' },
    pageSize: 12,
  });

  readonly roleCounts = computed(() => {
    const rows = this.team();
    const counts: Record<string, number> = { '': rows.length };
    for (const r of this.roles) counts[r] = 0;
    for (const u of rows) counts[u.role] += 1;
    return counts;
  });

  canSubmitCreate(): boolean {
    return this.name.trim() !== '' && this.email.trim() !== '' && this.password.length >= 8;
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const users = await this.userService.listUsers();
      this.team.set(users.filter((u) => u.role !== 'CLIENT'));
    } catch {
      this.error.set('Could not load team members. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  sortArrow(key: string): string {
    if (this.view.sortKey() !== key) return '';
    return this.view.sortDir() === 'asc' ? '↑' : '↓';
  }

  openCreate(): void {
    this.error.set(null);
    this.name = '';
    this.email = '';
    this.password = '';
    this.role = 'JUNIOR_CLOSER';
    this.showCreate.set(true);
  }

  async createUser(): Promise<void> {
    this.error.set(null);
    this.creating.set(true);
    try {
      const created = await this.userService.createUser({
        name: this.name.trim(),
        email: this.email.trim(),
        password: this.password,
        role: this.role,
      });
      this.team.update((rows) => [...rows, created]);
      this.showCreate.set(false);
      this.notice.set(`Created ${created.name} as ${ROLE_LABEL[created.role]}.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not create the account.'));
    } finally {
      this.creating.set(false);
    }
  }

  openDetail(user: AppUser): void {
    this.error.set(null);
    this.pendingRole.set(null);
    this.showResetPassword.set(false);
    this.newPassword = '';
    this.selected.set(user);
    this.salaryLoaded.set(false);
    this.salary.set(null);
    this.salaryDraft = null;
    if (user.role !== 'ADMIN') void this.loadSalary(user.id);
  }

  private async loadSalary(userId: string): Promise<void> {
    try {
      const month = new Date().toISOString().slice(0, 7);
      const row = (await this.payroll.report(month)).rows.find((r) => r.userId === userId);
      if (this.selected()?.id !== userId) return;
      this.salary.set(row?.salary?.basic ?? null);
      this.salaryDraft = this.salary();
      this.salaryLoaded.set(true);
    } catch {
      // leave the section hidden; the rest of the account modal still works
    }
  }

  async saveSalary(): Promise<void> {
    const user = this.selected();
    if (!user) return;
    this.error.set(null);
    this.savingSalary.set(true);
    try {
      const value = this.salaryDraft === null || (this.salaryDraft as unknown) === '' ? null : Number(this.salaryDraft);
      await this.payroll.setSalary(user.id, value);
      this.salary.set(value);
      this.notice.set(value === null ? `Salary cleared for ${user.name}.` : `Salary saved for ${user.name}.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not save the salary.'));
    } finally {
      this.savingSalary.set(false);
    }
  }

  closeDetail(): void {
    this.selected.set(null);
  }

  /** Switching your own role would invalidate your token mid-session. */
  isSelf(user: AppUser): boolean {
    return user.id === this.currentUserId();
  }

  async confirmRoleChange(): Promise<void> {
    const user = this.selected();
    const role = this.pendingRole();
    if (!user || !role) return;

    this.error.set(null);
    this.savingRole.set(true);
    try {
      const updated = await this.userService.updateRole(user.id, role);
      if (updated.role === 'CLIENT') {
        // Moved off the Team roster entirely — drop it from this list.
        this.team.update((rows) => rows.filter((u) => u.id !== user.id));
        this.selected.set(null);
      } else {
        this.team.update((rows) => rows.map((u) => (u.id === user.id ? updated : u)));
        this.selected.set(updated);
      }
      this.pendingRole.set(null);
      this.notice.set(`${updated.name} is now ${ROLE_LABEL[updated.role]}. They'll need to sign in again.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not change the role.'));
    } finally {
      this.savingRole.set(false);
    }
  }

  async resetPassword(): Promise<void> {
    const user = this.selected();
    if (!user || this.newPassword.length < 8) return;

    this.error.set(null);
    this.resettingPassword.set(true);
    try {
      const updated = await this.userService.resetPassword(user.id, this.newPassword);
      this.selected.set(updated);
      this.showResetPassword.set(false);
      this.newPassword = '';
      this.notice.set(`Password reset for ${updated.name}. They'll need to sign in again.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not reset the password.'));
    } finally {
      this.resettingPassword.set(false);
    }
  }
}
