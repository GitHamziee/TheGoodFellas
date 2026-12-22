import { Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { LucideCheck, LucideChevronDown } from '@lucide/angular';
import { apiErrorMessage } from '../../core/api';
import { PLAN_TYPE_OPTIONS } from '../../core/lead-options';
import { Lead, PlanType } from '../../core/models/lead.model';
import { AuthService } from '../../core/services/auth.service';
import { LeadService } from '../../core/services/lead.service';
import { uiZoom } from '../../core/ui-zoom';

/**
 * Plan type on the admin lead lists. Same look as the tracking-status pill: Admin/Manager click it
 * to open a small menu and the pick saves straight away. Everyone else sees plain text.
 */
@Component({
  selector: 'app-plan-type-control',
  imports: [LucideChevronDown, LucideCheck],
  template: `
    @if (!editable()) {
      <span class="plan-ro">{{ label() }}</span>
    } @else {
      <button type="button" [class]="cls()" [disabled]="busy()" aria-haspopup="menu" [attr.aria-expanded]="open()" (click)="toggle($event)">
        {{ label() }}
        <svg lucideChevronDown></svg>
      </button>
    }
    @if (open()) {
      <div class="panel" role="menu" [style.top.px]="top()" [style.left.px]="left()">
        @for (o of options; track o.value) {
          <button type="button" class="menu-item" (click)="pick(o.value)">
            {{ o.label }}
            @if (o.value === lead().planType) {<svg lucideCheck class="tick"></svg>}
          </button>
        }
      </div>
    }
    @if (error()) {<div class="error">{{ error() }}</div>}
  `,
  styles: `
    :host { display: inline-block; }
    .plan-ro { font-size: 0.82rem; font-weight: 600; }
    .panel {
      position: fixed; z-index: 60; min-width: 9rem; padding: 0.3rem;
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.16); display: flex; flex-direction: column;
    }
    .menu-item {
      display: flex; align-items: center; gap: 0.55rem; padding: 0.5rem 0.65rem; border: 0;
      border-radius: var(--radius-sm); background: transparent; color: var(--text);
      font: inherit; font-size: 0.82rem; font-weight: 600; text-align: left; cursor: pointer;
    }
    .menu-item:hover { background: var(--gray-50); }
    .tick { margin-left: auto; width: 14px; height: 14px; color: var(--gray-500); }
  `,
})
export class PlanTypeControl {
  private readonly leadService = inject(LeadService);
  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly lead = input.required<Lead>();
  readonly changed = output<Lead>();
  readonly options = PLAN_TYPE_OPTIONS;
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  protected readonly open = signal(false);
  protected readonly top = signal(0);
  protected readonly left = signal(0);
  protected readonly editable = computed(() => this.auth.role() === 'ADMIN' || this.auth.role() === 'MANAGER');
  protected readonly label = computed(() => PLAN_TYPE_OPTIONS.find((o) => o.value === this.lead().planType)?.label ?? 'Set plan');
  protected readonly cls = computed(() => (this.lead().planType ? 'trk' : 'trk trk--empty'));

  protected toggle(event: Event): void {
    event.stopPropagation();
    if (this.open()) return this.open.set(false);
    const z = uiZoom();
    const r = this.host.nativeElement.getBoundingClientRect();
    const panelHeight = 190;
    this.top.set((r.bottom + panelHeight * z > window.innerHeight ? Math.max(8, r.top - (panelHeight + 4) * z) : r.bottom + 4 * z) / z);
    this.left.set(Math.max(8, r.left / z));
    this.open.set(true);
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: Event): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  @HostListener('window:resize')
  close(): void {
    this.open.set(false);
  }

  async pick(value: PlanType): Promise<void> {
    this.open.set(false);
    if (value === this.lead().planType) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.leadService.setPlanType(this.lead().id, value);
      this.changed.emit({ ...this.lead(), planType: updated.planType });
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not update plan type.'));
    } finally {
      this.busy.set(false);
    }
  }
}
