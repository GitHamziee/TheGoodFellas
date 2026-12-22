import { Role } from './models/user.model';

export type NavIcon =
  | 'dashboard'
  | 'send'
  | 'history'
  | 'inbox'
  | 'users'
  | 'briefcase'
  | 'queue'
  | 'returned'
  | 'leads'
  | 'drafts'
  | 'chargeback'
  | 'cpl'
  | 'headset'
  | 'building'
  | 'analytics'
  | 'expenses'
  | 'states'
  | 'chat'
  | 'settings'
  | 'review'
  | 'call'
  | 'shield'
  | 'toolkit'
  | 'interviews';

export interface NavChild {
  label: string;
  path: string;
}

export interface NavItem {
  label: string;
  path: string;
  icon: NavIcon;
  /** Marks the item that carries the unread-message badge. */
  badge?: 'chat';
  /** Sub-pages. The parent is not itself a destination unless `tabs` is set. */
  children?: NavChild[];
  /**
   * With `children`: render ONE sidebar link (to the first child) and show the children as a
   * tab bar above the page instead of nesting them in the sidebar.
   */
  tabs?: boolean;
}

/** One sidebar link; its children appear as a tab bar above the page. */
const tabs = (label: string, icon: NavIcon, children: NavChild[]): NavItem => ({
  label,
  icon,
  tabs: true,
  children,
  path: children[0].path,
});

/** A collapsible sidebar section; `path` is only a stable key, the parent is not a link. */
const group = (label: string, icon: NavIcon, children: NavChild[]): NavItem => ({
  label,
  icon,
  children,
  path: children[0].path,
});

const analyticsTabs = (p: string) =>
  tabs('Analytics', 'analytics', [
    { label: 'Overall', path: `${p}/analytics/overall` },
    { label: 'Junior Closers', path: `${p}/analytics/junior-closers` },
    { label: 'Closers', path: `${p}/analytics/closers` },
    { label: 'Retention', path: `${p}/analytics/retention` },
    { label: 'Buyers', path: `${p}/analytics/clients` },
  ]);

const qaTabs = (p: string) =>
  tabs('QA Reports', 'review', [
    { label: 'Junior Transfer', path: `${p}/qa-reports/transfer-junior-closers` },
    { label: 'Closer Transfer', path: `${p}/qa-reports/transfer-closers` },
    { label: 'Junior Live Call', path: `${p}/qa-reports/live-call-junior-closers` },
    { label: 'Closer Live Call', path: `${p}/qa-reports/live-call-closers` },
    { label: 'Retention Transfer', path: `${p}/qa-reports/transfer-retention` },
    { label: 'Retention Live Call', path: `${p}/qa-reports/live-call-retention` },
  ]);

const resources = (p: string) =>
  group('Resources', 'toolkit', [
    { label: 'Buyers', path: `${p}/buyers` },
    { label: 'State Sheet', path: `${p}/state-sheet` },
    { label: 'Toolkit', path: `${p}/toolkit` },
  ]);

export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  JUNIOR_CLOSER: [
    { label: 'Dashboard', path: '/junior/dashboard', icon: 'dashboard' },
    { label: 'New Lead', path: '/junior/submit-lead', icon: 'send' },
    { label: 'Sent Back to Me', path: '/junior/returned', icon: 'returned' },
    { label: 'My Lead History', path: '/junior/my-leads', icon: 'history' },
    { label: 'Bonus and Salary', path: '/junior/bonus', icon: 'expenses' },
    { label: 'Attendance', path: '/junior/attendance', icon: 'briefcase' },
    { label: 'Team Chat', path: '/junior/chat', icon: 'chat', badge: 'chat' },
  ],
  CLOSER: [
    { label: 'Dashboard', path: '/closer/dashboard', icon: 'dashboard' },
    { label: 'New Lead', path: '/closer/new-lead', icon: 'send' },
    { label: 'Assigned Leads', path: '/closer/inbox', icon: 'inbox' },
    group('My Leads', 'history', [
      { label: 'Re-Writes', path: '/closer/returned' },
      { label: 'Drafts', path: '/closer/drafts' },
      { label: 'Lead History', path: '/closer/history' },
    ]),
    { label: 'Bonus and Salary', path: '/closer/bonus', icon: 'expenses' },
    { label: 'Attendance', path: '/closer/attendance', icon: 'briefcase' },
    resources('/closer'),
    { label: 'Team Chat', path: '/closer/chat', icon: 'chat', badge: 'chat' },
  ],
  ADMIN: [
    { label: 'Dashboard', path: '/admin/dashboard', icon: 'dashboard' },
    group('Leads', 'leads', [
      { label: 'CPA & Retention Leads', path: '/admin/leads' },
      { label: 'CPL Leads', path: '/admin/cpl-leads' },
      { label: 'Drafts', path: '/admin/drafts' },
      { label: 'Callbacks', path: '/admin/callbacks' },
      { label: 'Retention Imports', path: '/admin/retention' },
      { label: 'Retention History', path: '/admin/retention-history' },
    ]),
    group('People', 'users', [
      { label: 'Team', path: '/admin/team' },
      { label: 'Buyers', path: '/admin/clients' },
      { label: 'External Buyers', path: '/admin/external-clients' },
    ]),
    { label: 'Interview Sheet', path: '/admin/interviews', icon: 'interviews' },
    group('Money', 'expenses', [
      { label: 'Expenses', path: '/admin/expenses' },
      { label: 'Charge Backs', path: '/admin/charge-backs' },
    ]),
    group('Payroll', 'expenses', [
      { label: 'Salary Report', path: '/admin/payroll' },
      { label: 'Bonus Payouts', path: '/admin/bonuses' },
      { label: 'Bonus Rules', path: '/admin/bonus-rules' },
      { label: 'Attendance', path: '/admin/attendance' },
      { label: 'Attendance Policy', path: '/admin/attendance-policy' },
      { label: 'Activity Log', path: '/admin/activity-log' },
    ]),
    analyticsTabs('/admin'),
    qaTabs('/admin'),
    resources('/admin'),
    { label: 'Team Chat', path: '/admin/chat', icon: 'chat', badge: 'chat' },
    group('System', 'settings', [
      { label: 'Settings', path: '/admin/settings' },
      { label: 'IP Whitelist', path: '/admin/ip-whitelist' },
    ]),
  ],
  // Everything ADMIN has except Expenses.
  MANAGER: [
    { label: 'Dashboard', path: '/manager/dashboard', icon: 'dashboard' },
    group('Leads', 'leads', [
      { label: 'CPA & Retention Leads', path: '/manager/leads' },
      { label: 'CPL Leads', path: '/manager/cpl-leads' },
      { label: 'Drafts', path: '/manager/drafts' },
      { label: 'Callbacks', path: '/manager/callbacks' },
      { label: 'Retention Imports', path: '/manager/retention' },
      { label: 'Retention History', path: '/manager/retention-history' },
      { label: 'Charge Backs', path: '/manager/charge-backs' },
    ]),
    group('People', 'users', [
      { label: 'Team', path: '/manager/team' },
      { label: 'Buyers', path: '/manager/clients' },
      { label: 'External Buyers', path: '/manager/external-clients' },
    ]),
    { label: 'Interview Sheet', path: '/manager/interviews', icon: 'interviews' },
    group('Payroll', 'expenses', [
      { label: 'Salary Report', path: '/manager/payroll' },
      { label: 'Bonus Payouts', path: '/manager/bonuses' },
      { label: 'Bonus Rules', path: '/manager/bonus-rules' },
      { label: 'Attendance', path: '/manager/attendance' },
      { label: 'Attendance Policy', path: '/manager/attendance-policy' },
      { label: 'Activity Log', path: '/manager/activity-log' },
    ]),
    analyticsTabs('/manager'),
    qaTabs('/manager'),
    resources('/manager'),
    { label: 'Team Chat', path: '/manager/chat', icon: 'chat', badge: 'chat' },
    group('System', 'settings', [
      { label: 'Settings', path: '/manager/settings' },
      { label: 'IP Whitelist', path: '/manager/ip-whitelist' },
    ]),
  ],
  CLIENT: [
    { label: 'Dashboard', path: '/client/dashboard', icon: 'dashboard' },
    { label: 'CPA Leads', path: '/client/cpa-leads', icon: 'leads' },
    { label: 'CPL Leads', path: '/client/cpl-leads', icon: 'cpl' },
    { label: 'Chat', path: '/client/chat', icon: 'chat', badge: 'chat' },
  ],
  // Trimmed to Junior-Closer oversight only — Team Lead no longer sees anything
  // Closer-scoped (State Sheet, Closer analytics/QA) on this nav.
  TEAM_LEAD: [
    { label: 'Dashboard', path: '/team-lead/dashboard', icon: 'dashboard' },
    { label: 'Junior Closer Leads', path: '/team-lead/submitted-leads', icon: 'queue' },
    { label: 'Analytics', path: '/team-lead/analytics/junior-closers', icon: 'analytics' },
    tabs('QA Reports', 'review', [
      { label: 'Transfer', path: '/team-lead/qa-reports/transfer-junior-closers' },
      { label: 'Live Call', path: '/team-lead/qa-reports/live-call-junior-closers' },
    ]),
    { label: 'Team Chat', path: '/team-lead/chat', icon: 'chat', badge: 'chat' },
  ],
  QA_JUNIOR_CLOSER: [
    { label: 'Review Queue', path: '/qa-junior/review-queue', icon: 'review' },
    { label: 'Review History', path: '/qa-junior/review-history', icon: 'history' },
    { label: 'Write a Review', path: '/qa-junior/write-review', icon: 'call' },
    { label: 'Chat', path: '/qa-junior/chat', icon: 'chat', badge: 'chat' },
  ],
  QA_CLOSER: [
    { label: 'Review Queue', path: '/qa-closer/review-queue', icon: 'review' },
    { label: 'Review History', path: '/qa-closer/review-history', icon: 'history' },
    { label: 'Write a Review', path: '/qa-closer/write-review', icon: 'call' },
    { label: 'Toolkit', path: '/qa-closer/toolkit', icon: 'toolkit' },
    { label: 'Chat', path: '/qa-closer/chat', icon: 'chat', badge: 'chat' },
  ],
  QA_RETENTION: [
    { label: 'Review Queue', path: '/qa-retention/review-queue', icon: 'review' },
    { label: 'Review History', path: '/qa-retention/review-history', icon: 'history' },
    { label: 'Write a Review', path: '/qa-retention/write-review', icon: 'call' },
    { label: 'Chat', path: '/qa-retention/chat', icon: 'chat', badge: 'chat' },
  ],
  // Read-only view of every lead plus per-lead follow-up notes — no pipeline actions.
  RETENTION_MANAGER: [
    { label: 'My Queue', path: '/retention-manager/queue', icon: 'queue' },
    { label: 'My History', path: '/retention-manager/history', icon: 'history' },
    { label: 'Charge Backs', path: '/retention-manager/charge-backs', icon: 'chargeback' },
    group('Leads', 'leads', [
      { label: 'Retention Leads', path: '/retention-manager/leads' },
      { label: 'Retention History', path: '/retention-manager/retention-history' },
    ]),
    group('Resources', 'toolkit', [
      { label: 'Buyers', path: '/retention-manager/buyers' },
      { label: 'State Sheet', path: '/retention-manager/state-sheet' },
    ]),
    { label: 'Team Chat', path: '/retention-manager/chat', icon: 'chat', badge: 'chat' },
  ],
  // Salary reports and attendance-based adjustments — no lead/sales access.
  HR: [
    { label: 'Team', path: '/hr/team', icon: 'users' },
    { label: 'Interview Sheet', path: '/hr/interviews', icon: 'interviews' },
    { label: 'Salary Report', path: '/hr/payroll', icon: 'expenses' },
    { label: 'Bonus Payouts', path: '/hr/bonuses', icon: 'expenses' },
    { label: 'Attendance', path: '/hr/attendance', icon: 'briefcase' },
    { label: 'Attendance Policy', path: '/hr/attendance-policy', icon: 'settings' },
    { label: 'Activity Log', path: '/hr/activity-log', icon: 'briefcase' },
  ],
  // Enters interview candidates for HR and marks attendance — no pay figures, no leads.
  RECEPTIONIST: [
    { label: 'Interview Sheet', path: '/receptionist/interviews', icon: 'interviews' },
    { label: 'Interview History', path: '/receptionist/interview-history', icon: 'history' },
    { label: 'Attendance', path: '/receptionist/attendance', icon: 'briefcase' },
    { label: 'Attendance History', path: '/receptionist/attendance-history', icon: 'history' },
  ],
  RETENTION: [
    { label: 'Dashboard', path: '/retention/dashboard', icon: 'dashboard' },
    { label: 'New Lead', path: '/retention/new-lead', icon: 'send' },
    { label: 'Leads', path: '/retention/leads', icon: 'queue' },
    { label: 'History', path: '/retention/history', icon: 'analytics' },
    { label: 'Bonus and Salary', path: '/retention/bonus', icon: 'expenses' },
    { label: 'Attendance', path: '/retention/attendance', icon: 'briefcase' },
    group('Resources', 'toolkit', [
      { label: 'Buyers', path: '/retention/buyers' },
      { label: 'State Sheet', path: '/retention/state-sheet' },
    ]),
    { label: 'Team Chat', path: '/retention/chat', icon: 'chat', badge: 'chat' },
  ],
};

export const ROLE_LABEL: Record<Role, string> = {
  JUNIOR_CLOSER: 'Junior Closer',
  CLOSER: 'Closer',
  ADMIN: 'Admin',
  CLIENT: 'Buyer',
  TEAM_LEAD: 'Team Lead',
  QA_JUNIOR_CLOSER: 'QA — Junior Closer',
  QA_CLOSER: 'QA — Closer',
  QA_RETENTION: 'QA — Retention',
  RETENTION: 'Retention',
  MANAGER: 'Manager',
  RETENTION_MANAGER: 'Retention Manager',
  HR: 'HR',
  RECEPTIONIST: 'Receptionist',
};
