import { Component, input, model } from '@angular/core';
import { CheckResult, ReviewCheck, ScoreRow } from '../../core/models/review.model';

const OPTIONS: { value: CheckResult; label: string }[] = [
  { value: 'PASS', label: 'Pass' },
  { value: 'FAIL', label: 'Fail' },
  { value: 'NA', label: 'N/A' },
];

/** The editable scorecard — one segmented Pass / Fail / N/A control per check, with a
 *  required note that opens under any failed check. */
@Component({
  selector: 'app-score-rows',
  template: `
    <ul class="score">
      @for (row of rows(); track row.key) {
        <li class="score-row" [class.score-row--fail]="row.result === 'FAIL'">
          <div class="score-main">
            <div class="score-text">
              <span class="score-label">{{ row.label }}</span>
              <span class="score-hint">{{ row.hint }}</span>
            </div>
            <div class="score-seg" role="radiogroup" [attr.aria-label]="row.label">
              @for (o of options; track o.value) {
                <button
                  type="button"
                  role="radio"
                  class="score-opt"
                  [class.on]="row.result === o.value"
                  [class.on-pass]="row.result === o.value && o.value === 'PASS'"
                  [class.on-fail]="row.result === o.value && o.value === 'FAIL'"
                  [attr.aria-checked]="row.result === o.value"
                  (click)="setResult(row.key, o.value)"
                >{{ o.label }}</button>
              }
            </div>
          </div>
          @if (row.result === 'FAIL') {
            <textarea
              class="score-note"
              rows="2"
              placeholder="What is wrong?"
              [value]="row.note"
              (input)="setNote(row.key, $any($event.target).value)"
            ></textarea>
          }
        </li>
      }
    </ul>
  `,
  styleUrl: './review-scorecard.css',
})
export class ScoreRows {
  readonly rows = model.required<ScoreRow[]>();
  readonly options = OPTIONS;

  setResult(key: string, result: CheckResult): void {
    this.rows.update((rows) => rows.map((r) => (r.key === key ? { ...r, result } : r)));
  }

  setNote(key: string, note: string): void {
    this.rows.update((rows) => rows.map((r) => (r.key === key ? { ...r, note } : r)));
  }
}

/** Read-only scorecard for a saved review (history). */
@Component({
  selector: 'app-score-summary',
  template: `
    <ul class="score">
      @for (c of checks(); track c.key) {
        <li class="score-row" [class.score-row--fail]="c.result === 'FAIL'">
          <div class="score-main">
            <span class="score-label">{{ c.label }}</span>
            <span class="score-tag" [class.score-tag--pass]="c.result === 'PASS'" [class.score-tag--fail]="c.result === 'FAIL'">
              {{ c.result === 'NA' ? 'N/A' : c.result === 'PASS' ? 'Pass' : 'Fail' }}
            </span>
          </div>
          @if (c.note) {
            <p class="score-note-read">{{ c.note }}</p>
          }
        </li>
      }
    </ul>
  `,
  styleUrl: './review-scorecard.css',
})
export class ScoreSummary {
  readonly checks = input.required<ReviewCheck[]>();
}

/** Overall result of a scorecard in progress, mirroring the server's rule. */
export function scoreVerdict(rows: ScoreRow[]): 'PASS' | 'FAIL' | null {
  if (rows.some((r) => r.result === 'FAIL')) return 'FAIL';
  return rows.some((r) => r.result === 'PASS') ? 'PASS' : null;
}

/** Why a scorecard can't be submitted yet, or null when it can. */
export function scoreProblem(rows: ScoreRow[]): string | null {
  const unscored = rows.filter((r) => r.result === null).length;
  if (unscored) return `${unscored} left to score`;
  if (rows.every((r) => r.result === 'NA')) return 'Score at least one check';
  if (rows.some((r) => r.result === 'FAIL' && !r.note.trim())) return 'Add a note to each fail';
  return null;
}

