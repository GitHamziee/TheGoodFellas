import { Component } from '@angular/core';
import { QaTransferReport } from '../qa-transfer-report';

/** Transfer Report — every QA verdict on a Retention lead. */
@Component({
  selector: 'app-qa-transfer-retention',
  imports: [QaTransferReport],
  template: `
    <app-qa-transfer-report lane="retention" peopleLabel="Retention" />
  `,
})
export class QaTransferRetention {}
