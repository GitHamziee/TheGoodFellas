import { ChangeDetectorRef, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BONUS_SLUGS, BonusRules, DayRule, BonusService, BonusSlug } from '../../../core/services/bonus.service';
import { apiErrorMessage } from '../../../core/api';
import { toastNotice } from '../../../core/toast-notice';

/** Admin and Manager: the rates and tiers each sales role's bonus is calculated from. */
@Component({
  selector: 'app-admin-bonus-rules',
  imports: [FormsModule],
  template: `
    <div class="page">
    <header class="team-head br-head"><div class="team-title"><h1>Bonus Rules</h1></div></header>
    <div class="pills br-tabs">
      @for (r of roles; track r.slug) {
        <button type="button" class="pill" [class.active]="slug() === r.slug" (click)="pick(r.slug)">{{ r.label }}</button>
      }
    </div>

    <div class="card br-card">
      <section class="br-section">
        <h3>Monthly</h3>
        <div class="br-row br-row--2">
          <label>Target<span class="br-field"><input type="number" min="1" [(ngModel)]="form.monthlyThreshold" name="monthlyThreshold" /><em>sales</em></span></label>
          <label>Bonus<span class="br-field"><input type="number" min="0" [(ngModel)]="form.monthlyBase" name="monthlyBase" /><em>PKR</em></span></label>
        </div>
      </section>

      <section class="br-section">
        <h3>Plan rates</h3>
        <div class="br-row br-row--4">
          <label>Level<span class="br-field"><input type="number" min="0" [(ngModel)]="form.levelRate" name="levelRate" /><em>PKR</em></span></label>
          <label>Graded<span class="br-field"><input type="number" min="0" [(ngModel)]="form.gradedRate" name="gradedRate" /><em>PKR</em></span></label>
          <label>Modified<span class="br-field"><input type="number" min="0" [(ngModel)]="form.modifiedRate" name="modifiedRate" /><em>PKR</em></span></label>
          <label>GI<span class="br-field"><input type="number" min="0" [(ngModel)]="form.giRate" name="giRate" /><em>PKR</em></span></label>
        </div>
      </section>

      @if (slug() === 'retention') {
        <section class="br-section">
          <h3>Daily</h3>
          <div class="br-row br-row--5">
            <label>2 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="form.daily2" name="daily2" /><em>PKR</em></span></label>
            <label>3 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="form.daily3" name="daily3" /><em>PKR</em></span></label>
            <label>4 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="form.daily4" name="daily4" /><em>PKR</em></span></label>
            <label>5 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="form.daily5" name="daily5" /><em>PKR</em></span></label>
            <label>6+ sales<span class="br-field"><input type="number" min="0" [(ngModel)]="form.daily6" name="daily6" /><em>PKR</em></span></label>
          </div>
        </section>
      }

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }
      <footer class="br-foot">
        <button type="button" class="btn" [disabled]="saving()" (click)="save()">
          @if (saving()) { <span class="spinner"></span> Saving… } @else { Save }
        </button>
      </footer>
    </div>

    <div class="card br-card br-special">
      <header class="br-sd-top">
        <h3 class="br-sd-title">Special days</h3>
        @if (!formOpen()) {
          <button type="button" class="btn" (click)="openAdd()">Add special day</button>
        }
      </header>

      @if (formOpen()) {
        <section class="br-sd-formwrap">
          <h4 class="br-sd-formtitle">{{ editing() ? 'Edit special day' : 'New special day' }}</h4>
          <div class="br-sd-form">
            <label>Date<input type="date" [(ngModel)]="dayForm.day" name="sdDay" [disabled]="!!editing()" /></label>
            <label>2 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="dayForm.daily2" name="sd2" /><em>PKR</em></span></label>
            <label>3 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="dayForm.daily3" name="sd3" /><em>PKR</em></span></label>
            <label>4 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="dayForm.daily4" name="sd4" /><em>PKR</em></span></label>
            <label>5 sales<span class="br-field"><input type="number" min="0" [(ngModel)]="dayForm.daily5" name="sd5" /><em>PKR</em></span></label>
            <label>6+ sales<span class="br-field"><input type="number" min="0" [(ngModel)]="dayForm.daily6" name="sd6" /><em>PKR</em></span></label>
          </div>
          @if (dayError() || duplicate()) {
            <div class="error">{{ dayError() ?? (niceDay(dayForm.day) + ' already has special rates. Edit that day instead.') }}</div>
          }
          <div class="br-sd-actions">
            <button type="button" class="btn btn--ghost" (click)="closeForm()">Cancel</button>
            <button type="button" class="btn" [disabled]="savingDay() || !dayForm.day || duplicate()" (click)="saveDay()">
              @if (savingDay()) { <span class="spinner"></span> Saving… } @else { Save day }
            </button>
          </div>
        </section>
      }

      @if (removed()) {
        <div class="br-sd-undo" role="status">
          <span>{{ niceDay(removed()!.day) }} deleted.</span>
          <button type="button" class="br-sd-undo-btn" (click)="undo()">Undo</button>
        </div>
      }

      @if (dayRules().length) {
        <div class="br-sd-scroll">
          <table class="br-days">
            <thead>
              <tr><th scope="col" class="l">Date</th><th scope="col">2 sales</th><th scope="col">3 sales</th><th scope="col">4 sales</th><th scope="col">5 sales</th><th scope="col">6+ sales</th><th scope="col"></th></tr>
            </thead>
            <tbody>
              @for (r of dayRules(); track r.day) {
                <tr>
                  <th scope="row" class="l">{{ niceDay(r.day) }}@if (r.day === today) { <em class="br-sd-tag">Today</em> }</th>
                  <td>{{ r.daily2.toLocaleString() }}</td>
                  <td>{{ r.daily3.toLocaleString() }}</td>
                  <td>{{ r.daily4.toLocaleString() }}</td>
                  <td>{{ r.daily5.toLocaleString() }}</td>
                  <td>{{ r.daily6.toLocaleString() }}</td>
                  <td class="br-acts">
                    <button type="button" class="btn btn--ghost btn--sm" (click)="editDay(r)">Edit</button>
                    <button type="button" class="btn-link-danger" (click)="removeDay(r)">Delete</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
    </div>
  `,
  styles: `
    .br-head { margin-bottom: 20px; }
    .br-tabs { margin-bottom: 20px; }
    .br-card { padding: 0; max-width: 960px; }
    .br-section { padding: 20px 24px; border-bottom: 1px solid var(--border); }
    .br-section h3 { margin: 0 0 14px; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-muted, #6b6b6b); }
    .br-row { display: grid; gap: 16px; }
    .br-row--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .br-row--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .br-special { margin-top: 20px; overflow: hidden; }
    .br-sd-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 24px; }
    .br-sd-title { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-muted, #6b6b6b); }
    .br-sd-formwrap { padding: 20px 24px; background: #fbf8ee; border-top: 1px solid #ece3c8; display: flex; flex-direction: column; gap: 16px; }
    .br-sd-formtitle { margin: 0; font-size: 14px; font-weight: 600; }
    .br-sd-form { display: grid; grid-template-columns: 1.3fr repeat(5, minmax(0, 1fr)); gap: 16px; }
    .br-sd-form label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 600; margin: 0; }
    .br-sd-form input { width: 100%; margin: 0; }
    .br-sd-formwrap .error { margin: 0; }
    .br-sd-actions { display: flex; justify-content: flex-end; gap: 12px; }
    .br-sd-undo { display: flex; align-items: center; gap: 8px; padding: 8px 24px; background: #f4f4f5; border-top: 1px solid var(--border); font-size: 14px; }
    .br-sd-undo-btn { border: 0; background: transparent; font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; padding: 6px 8px; }
    .br-sd-scroll { overflow-x: auto; border-top: 1px solid var(--border); }
    .br-days { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
    .br-days th, .br-days td { padding: 12px; text-align: right; border-bottom: 1px solid var(--border); }
    .br-days thead th { font-size: 13px; font-weight: 500; color: var(--text-muted, #6b6b6b); }
    .br-days tbody tr:last-child th, .br-days tbody tr:last-child td { border-bottom: 0; }
    .br-days .l { text-align: left; padding-left: 24px; font-weight: 600; white-space: nowrap; }
    .br-sd-tag { margin-left: 8px; padding: 2px 8px; border-radius: 999px; font-style: normal; font-size: 12px; font-weight: 600; background: #f3ead0; color: #5c4a12; }
    .br-acts { white-space: nowrap; padding-right: 20px !important; }
    .br-acts > * { margin-left: 6px; }
    .btn-link-danger { border: 0; background: transparent; color: #a3241c; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; padding: 8px 10px; border-radius: 8px; }
    .btn-link-danger:hover { background: rgba(163, 36, 28, 0.08); }
    .br-row--5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .br-row label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 600; margin: 0; }
    .br-field { position: relative; display: block; }
    .br-field input { width: 100%; padding-right: 48px; margin: 0; }
    .br-field em { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 11px; font-weight: 500; color: var(--text-muted, #6b6b6b); pointer-events: none; }
    .br-foot { display: flex; justify-content: flex-end; padding: 16px 24px; }
    .br-card .error { margin: 16px 24px 0; }
    @media (max-width: 760px) {
      .br-row--4, .br-row--5, .br-sd-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
  `,
})
export class AdminBonusRules implements OnInit {
  private readonly bonuses = inject(BonusService);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly roles = BONUS_SLUGS;
  readonly slug = signal<BonusSlug>('retention');
  readonly roleLabel = () => this.roles.find((r) => r.slug === this.slug())?.label ?? '';
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  form: BonusRules = { monthlyThreshold: 15, monthlyBase: 0, daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0, levelRate: 0, gradedRate: 0, modifiedRate: 0, giRate: 0 };

  readonly today = new Date().toLocaleDateString('en-CA');
  niceDay(day: string): string {
    const d = new Date(`${day}T00:00:00`);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  readonly formOpen = signal(false);
  readonly editing = signal<string | null>(null);
  readonly removed = signal<DayRule | null>(null);
  readonly dayRules = signal<DayRule[]>([]);
  readonly savingDay = signal(false);
  readonly dayError = signal<string | null>(null);
  dayForm: DayRule = { day: '', daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0 };

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  pick(slug: BonusSlug): void {
    this.slug.set(slug);
    void this.load();
  }

  private async load(): Promise<void> {
    this.error.set(null);
    this.dayError.set(null);
    this.formOpen.set(false);
    this.editing.set(null);
    this.removed.set(null);
    const slug = this.slug();
    try {
      const [rules, days] = await Promise.all([this.bonuses.rules(slug), this.bonuses.dayRules(slug)]);
      if (slug === this.slug()) {
        this.form = { ...rules };
        this.dayRules.set(days);
        this.dayForm = { day: '', daily2: rules.daily2, daily3: rules.daily3, daily4: rules.daily4, daily5: rules.daily5, daily6: rules.daily6 };
        this.cdr.markForCheck();
      }
    } catch (err) {
      if (slug === this.slug()) this.error.set(apiErrorMessage(err, 'Could not load bonus rules.'));
    }
  }

  async save(): Promise<void> {
    this.error.set(null);
    this.saving.set(true);
    try {
      this.form = { ...(await this.bonuses.saveRules(this.slug(), { ...this.form })) };
      this.cdr.markForCheck();
      this.notice.set('Bonus rules saved.');
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not save the bonus rules.'));
    } finally {
      this.saving.set(false);
    }
  }

  duplicate(): boolean {
    return !this.editing() && !!this.dayForm.day && this.dayRules().some((r) => r.day === this.dayForm.day);
  }

  openAdd(): void {
    this.dayError.set(null);
    this.removed.set(null);
    this.editing.set(null);
    this.dayForm = { day: '', daily2: this.form.daily2, daily3: this.form.daily3, daily4: this.form.daily4, daily5: this.form.daily5, daily6: this.form.daily6 };
    this.formOpen.set(true);
  }

  editDay(rule: DayRule): void {
    this.dayError.set(null);
    this.removed.set(null);
    this.editing.set(rule.day);
    this.dayForm = { ...rule };
    this.formOpen.set(true);
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editing.set(null);
    this.dayError.set(null);
  }

  async saveDay(): Promise<void> {
    this.dayError.set(null);
    this.savingDay.set(true);
    try {
      await this.bonuses.saveDayRule(this.slug(), { ...this.dayForm });
      this.dayRules.set(await this.bonuses.dayRules(this.slug()));
      this.closeForm();
      this.notice.set('Special day saved.');
    } catch (err) {
      this.dayError.set(apiErrorMessage(err, 'Could not save the special day.'));
    } finally {
      this.savingDay.set(false);
    }
  }

  async removeDay(rule: DayRule): Promise<void> {
    this.dayError.set(null);
    try {
      await this.bonuses.deleteDayRule(this.slug(), rule.day);
      this.dayRules.set(await this.bonuses.dayRules(this.slug()));
      this.closeForm();
      this.removed.set(rule);
    } catch (err) {
      this.dayError.set(apiErrorMessage(err, 'Could not remove the special day.'));
    }
  }

  async undo(): Promise<void> {
    const rule = this.removed();
    if (!rule) return;
    try {
      await this.bonuses.saveDayRule(this.slug(), rule);
      this.dayRules.set(await this.bonuses.dayRules(this.slug()));
      this.removed.set(null);
    } catch (err) {
      this.dayError.set(apiErrorMessage(err, 'Could not restore the special day.'));
    }
  }
}
