import { Component, ElementRef, OnDestroy, computed, effect, input, signal, viewChild } from '@angular/core';
import { LucidePause, LucidePlay } from '@lucide/angular';

const BAR_COUNT = 36;
const SPEEDS = [1, 1.5, 2];

/** Loudness per slice of the recording, scaled so the loudest slice is full height. */
async function waveform(src: string): Promise<{ bars: number[]; duration: number }> {
  const data = await (await fetch(src)).arrayBuffer();
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(data);
    const samples = audio.getChannelData(0);
    const size = Math.max(1, Math.floor(samples.length / BAR_COUNT));
    const levels = Array.from({ length: BAR_COUNT }, (_, i) => {
      const slice = samples.subarray(i * size, (i + 1) * size);
      let sum = 0;
      for (const sample of slice) sum += sample * sample;
      return Math.sqrt(sum / (slice.length || 1));
    });
    const loudest = Math.max(...levels) || 1;
    return { bars: levels.map((l) => Math.max(0.12, l / loudest)), duration: audio.duration };
  } finally {
    void context.close();
  }
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Only one voice note plays at a time. */
let playing: HTMLAudioElement | null = null;

@Component({
  selector: 'app-voice-player',
  imports: [LucidePlay, LucidePause],
  template: `
    <audio
      #audio
      preload="metadata"
      [src]="src()"
      (loadedmetadata)="onMetadata()"
      (timeupdate)="position.set(audio.currentTime)"
      (play)="onPlay()"
      (pause)="isPlaying.set(false)"
      (ended)="onEnded()"
    ></audio>

    <button type="button" class="play" [attr.aria-label]="isPlaying() ? 'Pause' : 'Play'" (click)="toggle()">
      @if (isPlaying()) {
        <svg lucidePause></svg>
      } @else {
        <svg lucidePlay></svg>
      }
    </button>

    <div class="body">
      <div class="wave">
        @for (bar of bars(); track $index) {
          <span [class.on]="$index < playedBars()" [style.height.%]="bar * 100"></span>
        }
        <input
          type="range"
          min="0"
          step="0.1"
          aria-label="Seek"
          [max]="duration()"
          [value]="position()"
          (input)="seek($event)"
        />
      </div>
      <span class="time">{{ label() }}</span>
    </div>

    <button type="button" class="speed" aria-label="Playback speed" (click)="cycleSpeed()">{{ speed() }}×</button>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      width: 17rem;
      max-width: 100%;
      padding: 0.2rem 0;
    }
    button {
      border: 0;
      font: inherit;
      cursor: pointer;
      flex-shrink: 0;
    }
    .play {
      display: grid;
      place-items: center;
      width: 2.4rem;
      height: 2.4rem;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--gold-400), var(--gold-600));
      color: var(--ink-950);
      box-shadow: var(--shadow-sm);
    }
    .play:hover {
      filter: brightness(1.07);
    }
    .play svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
    }
    .body {
      flex: 1;
      min-width: 0;
    }
    .wave {
      position: relative;
      display: flex;
      align-items: center;
      gap: 2px;
      height: 1.7rem;
    }
    .wave span {
      flex: 1;
      border-radius: 999px;
      background: var(--gray-300);
    }
    .wave span.on {
      background: var(--gold-600);
    }
    /* Invisible, but it provides clicking, dragging and keyboard seeking over the bars. */
    .wave input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      opacity: 0;
      cursor: pointer;
    }
    .wave:focus-within {
      outline: 2px solid var(--gold-400);
      outline-offset: 2px;
    }
    .time {
      display: block;
      font-size: 0.66rem;
      color: var(--gray-500);
      font-variant-numeric: tabular-nums;
    }
    .speed {
      width: 2.3rem;
      padding: 0.15rem 0;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.06);
      color: var(--gray-700);
      font-size: 0.68rem;
      font-weight: 800;
    }
  `,
})
export class VoicePlayer implements OnDestroy {
  /** Object URL of the recording. */
  readonly src = input.required<string>();

  private readonly audio = viewChild.required<ElementRef<HTMLAudioElement>>('audio');

  readonly isPlaying = signal(false);
  readonly position = signal(0);
  readonly duration = signal(0);
  readonly speed = signal(1);
  /** Flat until decoded — and stays flat if this browser can't decode the format. */
  readonly bars = signal<number[]>(Array<number>(BAR_COUNT).fill(0.2));

  readonly playedBars = computed(() =>
    this.duration() ? Math.round((this.position() / this.duration()) * BAR_COUNT) : 0
  );
  /** Total length at rest, elapsed time once under way. */
  readonly label = computed(() => clock(this.position() || this.duration()));

  constructor() {
    effect(() => {
      void waveform(this.src())
        .then(({ bars, duration }) => {
          this.bars.set(bars);
          this.duration.set(duration);
        })
        .catch(() => undefined);
    });
  }

  ngOnDestroy(): void {
    this.audio().nativeElement.pause();
  }

  onMetadata(): void {
    const el = this.audio().nativeElement;
    if (Number.isFinite(el.duration)) {
      this.duration.set(el.duration);
      return;
    }
    // Recorded webm carries no duration; seeking far past the end makes the browser work it out.
    el.addEventListener('timeupdate', () => (el.currentTime = 0), { once: true });
    el.currentTime = 1e101;
  }

  toggle(): void {
    const el = this.audio().nativeElement;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  }

  onPlay(): void {
    const el = this.audio().nativeElement;
    if (playing !== el) playing?.pause();
    playing = el;
    el.playbackRate = this.speed();
    this.isPlaying.set(true);
  }

  onEnded(): void {
    this.audio().nativeElement.currentTime = 0;
    this.position.set(0);
    this.isPlaying.set(false);
  }

  seek(event: Event): void {
    const time = Number((event.target as HTMLInputElement).value);
    this.audio().nativeElement.currentTime = time;
    this.position.set(time);
  }

  cycleSpeed(): void {
    this.speed.set(SPEEDS[(SPEEDS.indexOf(this.speed()) + 1) % SPEEDS.length]);
    this.audio().nativeElement.playbackRate = this.speed();
  }
}
