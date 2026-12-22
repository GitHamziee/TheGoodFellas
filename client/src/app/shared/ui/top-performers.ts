import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../../core/config';
import type { ApiSuccess } from '../../core/api';
import { reloadOnChange } from '../../core/live-reload';
import { Leaderboard, LeaderboardData } from './leaderboard';

type Performer = { userId: string; name: string; count: number };
type Payload = { weekStart: string; month: string; week: Performer[]; monthly: Performer[] };

function board(title: string, tag: string, noun: string, rows: Performer[]): LeaderboardData {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return {
    title,
    tag,
    link: '.',
    rows: rows.map((r) => ({
      id: r.userId,
      name: r.name,
      sub: noun,
      value: String(r.count),
      unit: r.count === 1 ? 'sale' : 'sales',
      pct: Math.round((r.count / max) * 100),
    })),
  };
}

/** Top 3 of the viewer's own role: this week's approved sales and this month's paid sales. */
@Component({
  selector: 'app-top-performers',
  imports: [Leaderboard],
  template: `
    @if (week(); as w) {
      <div class="arena-grid">
        <app-leaderboard [board]="w" [tone]="tone()" />
        <app-leaderboard [board]="month()!" [tone]="tone()" />
      </div>
    }
  `,
})
export class TopPerformers implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly live = reloadOnChange(() => this.ngOnInit());
  /** Admin/Manager only: which role's board to show. Everyone else gets their own. */
  readonly role = input<string | null>(null);
  readonly tone = input<'closer' | 'junior'>('closer');
  readonly week = signal<LeaderboardData | null>(null);
  readonly month = signal<LeaderboardData | null>(null);

  async ngOnInit() {
    try {
      const params: Record<string, string> = this.role() ? { role: this.role()! } : {};
      const res = await firstValueFrom(this.http.get<ApiSuccess<Payload>>(`${API_BASE_URL}/top-performers`, { params }));
      this.week.set(board('Top 3 of the Week', 'Approved sales', 'approved this week', res.data.week));
      this.month.set(board('Top 3 of the Month', 'Paid sales', 'paid this month', res.data.monthly));
    } catch {
      this.week.set(null);
    }
  }
}
