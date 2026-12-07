import { Component, ElementRef, computed, effect, input, model, output, viewChild } from '@angular/core';
import { LucideCheck, LucideCircleAlert, LucideNotebookPen } from '@lucide/angular';
import { DRAFT_REASON_OPTIONS } from '../../core/lead-options';
import { DraftReason } from '../../core/models/lead.model';
import { Modal } from './modal';

/** "Save as draft" dialog shared by every lead form: pick a reason (tiles), type one for Other, save. */
@Component({
  selector: 'app-draft-reason-modal',
  imports: [Modal, LucideCheck, LucideCircleAlert, LucideNotebookPen],
  template: `
    <app-modal title="Save as draft" [subtitle]="customer() ?? ''" [dark]="true" (close)="close.emit()">
      @if (error()) {
        <div class="error dr-error"><svg lucideCircleAlert></svg>{{ error() }}</div>
      }
      <span class="dr-label">Reason</span>
      <div class="dr-grid" role="radiogroup" aria-label="Draft reason">
        @for (o of options; track o.value) {
          <button
            type="button"
            role="radio"
            class="dr-tile"
            [class.dr-tile--on]="reason() === o.value"
            [attr.aria-checked]="reason() === o.value"
            (click)="pick(o.value)"
          >
            <span class="dr-dot">@if (reason() === o.value) {<svg lucideCheck></svg>}</span>
            {{ o.label }}
          </button>
        }
      </div>

      @if (reason() === 'OTHER') {
        <label class="dr-other">
          <span class="dr-label">Custom reason</span>
          <input
            #otherInput
            type="text"
            maxlength="200"
            placeholder="Type the reason…"
            [value]="note() ?? ''"
            (input)="note.set($any($event.target).value)"
            (keydown.enter)="valid() && save.emit()"
          />
        </label>
      }

      <button footer class="btn" type="button" [disabled]="!valid() || saving()" (click)="save.emit()">
        @if (saving()) {
          <span class="spinner"></span> Saving…
        } @else {
          <svg lucideNotebookPen></svg> Save as draft
        }
      </button>
    </app-modal>
  `,
  styles: `
    .dr-error { margin: 0 0 1rem; }

    .dr-label {
      display: block;
      margin-bottom: 0.55rem;
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--gray-500);
    }

    .dr-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.5rem;
    }

    .dr-tile {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      min-height: 2.75rem;
      padding: 0.55rem 0.75rem;
      border: 1.5px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: 0.85rem;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      transition: border-color 0.13s ease, background 0.13s ease, box-shadow 0.13s ease;
    }

    /* A lone tile on the last row spans it instead of leaving a gap. */
    .dr-tile:last-child:nth-child(3n + 1) { grid-column: 1 / -1; }
    .dr-tile:last-child:nth-child(3n + 2) { grid-column: span 2; }

    .dr-tile:hover { border-color: var(--gold-300); background: var(--gold-50); }
    .dr-tile:focus-visible { outline: 2px solid var(--gold-500); outline-offset: 2px; }

    .dr-tile--on,
    .dr-tile--on:hover {
      border-color: var(--gold-500);
      background: var(--gold-50);
      box-shadow: 0 0 0 3px rgba(212, 175, 55, 0.18);
    }

    .dr-dot {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.1rem;
      height: 1.1rem;
      border: 1.5px solid var(--gray-300);
      border-radius: 50%;
      transition: background 0.13s ease, border-color 0.13s ease;
    }

    .dr-tile--on .dr-dot { border-color: var(--gold-500); background: var(--gold-500); color: var(--ink-900); }
    .dr-dot svg { width: 12px; height: 12px; stroke-width: 3; }

    .dr-other { display: block; margin-top: 1.1rem; animation: dr-in 0.16s ease both; }
    .dr-other input { width: 100%; }

    @keyframes dr-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }

    @media (max-width: 560px) {
      .dr-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    @media (prefers-reduced-motion: reduce) {
      .dr-other { animation: none; }
    }
  `,
})
export class DraftReasonModal {
  readonly reason = model<DraftReason | null | undefined>();
  readonly note = model<string | null | undefined>();
  readonly saving = input(false);
  /** A failed save, shown here rather than on the page hidden behind the dialog. */
  readonly error = input<string | null>(null);
  /** Shown under the title so it's clear which call is being parked. */
  readonly customer = input<string | null | undefined>(null);
  readonly save = output<void>();
  readonly close = output<void>();

  readonly options = DRAFT_REASON_OPTIONS;
  private readonly otherInput = viewChild<ElementRef<HTMLInputElement>>('otherInput');

  readonly valid = computed(() => !!this.reason() && (this.reason() !== 'OTHER' || !!this.note()?.trim()));

  constructor() {
    effect(() => this.otherInput()?.nativeElement.focus());
  }

  pick(value: DraftReason): void {
    this.reason.set(value);
  }
}
