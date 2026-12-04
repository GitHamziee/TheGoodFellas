import { Component, input } from '@angular/core';
import { US_STATES, stateCode } from '../../core/us-states';

/** Tile-grid map of the US: postal codes laid out roughly where the states are, row by row.
 * `.` is an empty cell. */
const LAYOUT = [
  'AK . . . . . . . . . ME',
  '. . . . . . . . . VT NH',
  'WA ID MT ND MN IL WI MI NY MA .',
  'OR NV WY SD IA IN OH PA NJ CT RI',
  'CA UT CO NE MO KY WV VA MD DE .',
  '. AZ NM KS AR TN NC SC DC . .',
  '. . . OK LA MS AL GA . . .',
  'HI . . TX . . . . FL . .',
];

const NAME_BY_CODE = new Map(US_STATES.map((name) => [stateCode(name), name as string]));

const TILES = LAYOUT.flatMap((line, row) =>
  line.split(' ').flatMap((code, col) =>
    code === '.' ? [] : [{ code, name: NAME_BY_CODE.get(code)!, row: row + 1, col: col + 1 }],
  ),
);

@Component({
  selector: 'app-state-map',
  template: `
    <div class="map">
      @for (t of tiles; track t.code) {
        <span
          class="tile"
          [class.approved]="approved().includes(t.name)"
          [class.denied]="denied().includes(t.name)"
          [style.grid-row]="t.row"
          [style.grid-column]="t.col"
          [title]="t.name + ': ' + status(t.name)"
          [attr.aria-label]="t.name + ': ' + status(t.name)"
          role="img"
        >
          {{ t.code }}
        </span>
      }
    </div>
  `,
  styles: `
    :host { display: block; }

    .map {
      display: grid;
      grid-template-columns: repeat(11, minmax(0, 1fr));
      gap: 3px;
      max-width: var(--map-width, 660px);
      margin-inline: auto;
    }

    .tile {
      display: grid;
      place-items: center;
      aspect-ratio: 1;
      min-width: 0;
      padding: 0;
      border: 1px solid var(--gray-200);
      border-radius: 22%;
      background: var(--gray-100);
      color: var(--gray-500);
      font: inherit;
      font-size: clamp(0.55rem, 0.9vw, 0.68rem);
      font-weight: 800;
    }

    .tile.approved {
      border-color: #1f6b3a;
      background: #2e9a55;
      color: #fff;
    }

    .tile.denied {
      border-color: var(--danger-600);
      background: repeating-linear-gradient(45deg, var(--danger-50) 0 4px, #fbdada 4px 8px);
      color: var(--danger-700);
    }
  `,
})
export class StateMap {
  readonly approved = input<string[]>([]);
  readonly denied = input<string[]>([]);
  readonly tiles = TILES;

  status(name: string): string {
    if (this.approved().includes(name)) return 'approved';
    return this.denied().includes(name) ? 'denied' : 'not set';
  }
}
