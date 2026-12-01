import { Component } from '@angular/core';
import { QaCallReport } from '../qa-call-report';

/** Live Call Report — issues flagged against Retention staff. */
@Component({
  selector: 'app-qa-live-call-retention',
  imports: [QaCallReport],
  template: `
    <app-qa-call-report
      lane="retention"
      peopleLabel="Retention"
      subtitle="Live-call issues QA has flagged for each Retention person — repeat offenders, trend and full comment history."
    />
  `,
})
export class QaLiveCallRetention {}
