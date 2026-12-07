import { signal } from '@angular/core';

/** Form contents with empty values dropped and keys sorted, so `{}` and `{ email: '' }` compare equal. */
function serialize(form: object): string {
  return JSON.stringify(
    Object.entries(form)
      .filter(([, v]) => !(v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * Unsaved-changes state for one lead form page (paired with `unsavedChangesGuard` and
 * `<app-leave-confirm>`): compares the form against its last clean snapshot and holds a
 * pending navigation open while the user decides.
 */
export class LeaveConfirm {
  readonly open = signal(false);
  private snapshot: string;
  private released = false;
  private decide: ((leave: boolean) => void) | null = null;

  constructor(private readonly read: () => object) {
    this.snapshot = serialize(read());
  }

  /** Call once a loaded lead is in the form. Re-snapshots after render too, so inputs that
   *  normalize their value on first paint don't count as an edit. */
  markClean(): void {
    this.snapshot = serialize(this.read());
    setTimeout(() => (this.snapshot = serialize(this.read())));
  }

  /** The navigation that follows a submit / save — never ask about it. */
  release(): void {
    this.released = true;
  }

  get pending(): boolean {
    return this.decide !== null;
  }

  dirty(): boolean {
    return !this.released && serialize(this.read()) !== this.snapshot;
  }

  ask(): boolean | Promise<boolean> {
    if (!this.dirty()) return true;
    this.settle(false);
    this.open.set(true);
    return new Promise<boolean>((resolve) => (this.decide = resolve));
  }

  stay(): void {
    this.open.set(false);
    this.settle(false);
  }

  discard(): void {
    this.open.set(false);
    this.released = true;
    this.settle(true);
  }

  /** Hands off to the draft dialog; the navigation stays held until `settle`. */
  hold(): void {
    this.open.set(false);
  }

  settle(leave: boolean): void {
    const decide = this.decide;
    this.decide = null;
    decide?.(leave);
  }

  /** Browser refresh / tab close — only the browser's own prompt is possible there. */
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
}
