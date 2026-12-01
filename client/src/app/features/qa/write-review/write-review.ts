import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideCircleCheck, LucideUserCheck } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { qaReviewLane } from '../qa-lane';
import { UserService } from '../../../core/services/user.service';
import { CallReviewService } from '../../../core/services/call-review.service';
import { CallLeadRef, QaReviewLane } from '../../../core/models/review.model';
import { formatDate, getAvatarTone, getInitials } from '../../../core/format-utils';
import { Select, SelectOption } from '../../../shared/ui/select';
import { EmptyState, SearchBox, SkeletonRows } from '../../../shared/ui/ui';

interface Person {
  id: string;
  name: string;
  email: string;
}

/**
 * Write a Review — the live-call QA flow: pick a person, optionally the lead the call was
 * about, and flag what went wrong. There's no "pass" side — a call with nothing wrong just doesn't
 * get logged, so this is an issue log, not a rating. Mounted at /qa-junior, /qa-closer
 * and /qa-retention; the person list and label swap based on the logged-in user's role, same
 * lane-by-role pattern as the Review Queue/History pages.
 */
@Component({
  selector: 'app-qa-write-review',
  imports: [FormsModule, Select, SearchBox, EmptyState, SkeletonRows, LucideUserCheck, LucideCircleCheck],
  templateUrl: './write-review.html',
  styleUrls: ['../review-queue/review-queue.css', './write-review.css'],
})
export class QaWriteReview implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly userService = inject(UserService);
  private readonly callReviewService = inject(CallReviewService);

  readonly lane = computed<QaReviewLane>(() => qaReviewLane(this.auth.role()));
  readonly personTitle = computed(() => {
    switch (this.lane()) {
      case 'JUNIOR_CLOSER':
        return 'Junior Closer';
      case 'RETENTION':
        return 'Retention';
      default:
        return 'Closer';
    }
  });

  readonly people = signal<Person[]>([]);
  readonly loadingPeople = signal(true);
  readonly personSearch = signal('');

  readonly saved = signal(false);

  readonly chosenPersonId = signal<string | null>(null);
  readonly personLeads = signal<CallLeadRef[]>([]);
  readonly loadingLeads = signal(false);
  readonly chosenLeadId = signal('');
  readonly leadOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'Not tied to a lead' },
    ...this.personLeads().map((l) => ({
      value: l.id,
      label: `${l.customerName}${l.state ? ' · ' + l.state : ''} · ${formatDate(l.createdAt)}`,
    })),
  ]);
  readonly comment = signal('');
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);

  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;

  readonly filteredPeople = computed(() => {
    const term = this.personSearch().trim().toLowerCase();
    const people = this.people();
    if (!term) return people;
    return people.filter((p) => p.name.toLowerCase().includes(term) || p.email.toLowerCase().includes(term));
  });

  async ngOnInit(): Promise<void> {
    this.loadingPeople.set(true);
    try {
      this.people.set(await this.loadPeople());
    } finally {
      this.loadingPeople.set(false);
    }
  }

  private loadPeople(): Promise<Person[]> {
    switch (this.lane()) {
      case 'JUNIOR_CLOSER':
        return this.userService.listJuniorClosers();
      case 'RETENTION':
        return this.userService.listRetention();
      default:
        return this.userService.listClosers();
    }
  }

  /** Picking a person loads the leads they worked so the call can be tied to one. */
  async choosePerson(id: string): Promise<void> {
    this.saved.set(false);
    this.chosenPersonId.set(id);
    this.chosenLeadId.set('');
    this.personLeads.set([]);
    this.loadingLeads.set(true);
    try {
      this.personLeads.set(await this.callReviewService.leadsFor(id));
    } catch {
      this.personLeads.set([]);
    } finally {
      this.loadingLeads.set(false);
    }
  }

  async submit(): Promise<void> {
    const personId = this.chosenPersonId();
    if (!personId) {
      this.error.set('Pick who this review is about');
      return;
    }
    if (!this.comment().trim()) {
      this.error.set('Describe what happened on the call');
      return;
    }

    this.submitting.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      await this.callReviewService.submit(personId, this.comment(), this.chosenLeadId());
      this.saved.set(true);
      this.chosenPersonId.set(null);
      this.personLeads.set([]);
      this.chosenLeadId.set('');
      this.comment.set('');
    } catch {
      this.error.set('Could not save the review — try again.');
    } finally {
      this.submitting.set(false);
    }
  }
}
