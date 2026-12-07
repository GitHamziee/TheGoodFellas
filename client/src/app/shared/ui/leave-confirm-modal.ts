import { Component, input, output } from '@angular/core';
import { LucideNotebookPen, LucideTrash2 } from '@lucide/angular';
import { Modal } from './modal';

/** "Leave this lead?" — shown by a lead form's LeaveConfirm when navigating away with unsaved entries. */
@Component({
  selector: 'app-leave-confirm',
  imports: [Modal, LucideNotebookPen, LucideTrash2],
  template: `
    <app-modal title="Leave this lead?" [subtitle]="customer() ?? ''" [dark]="true" closeLabel="Keep editing" (close)="stay.emit()">
      <p style="margin: 0">
        {{ canDraft() ? "What you've entered will be lost unless you save it as a draft." : "What you've entered will be lost." }}
      </p>
      <button footer class="btn btn--danger" type="button" (click)="discard.emit()">
        <svg lucideTrash2></svg> Discard
      </button>
      @if (canDraft()) {
        <button footer class="btn" type="button" (click)="draft.emit()">
          <svg lucideNotebookPen></svg> Save as draft
        </button>
      }
    </app-modal>
  `,
})
export class LeaveConfirmModal {
  readonly customer = input<string | null | undefined>(null);
  readonly canDraft = input(false);
  readonly stay = output<void>();
  readonly discard = output<void>();
  readonly draft = output<void>();
}
