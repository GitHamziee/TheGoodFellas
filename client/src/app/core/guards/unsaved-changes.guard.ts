import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AuthService } from '../services/auth.service';

/** A form page that may hold unsaved work; it decides (e.g. via a dialog) whether to let the user leave. */
export interface LeavesWithUnsavedChanges {
  canLeave(): boolean | Promise<boolean>;
}

/**
 * Asks the page before navigating away. Skipped once the session is gone (logout, forced
 * 401 logout) — nothing could be saved then anyway.
 */
export const unsavedChangesGuard: CanDeactivateFn<LeavesWithUnsavedChanges> = (component) => {
  if (!inject(AuthService).isAuthenticated()) return true;
  return component.canLeave();
};
