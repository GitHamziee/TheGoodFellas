import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { BonusDayRow, MyDayLead, BonusPersonRow, BonusRules, BonusService, BonusSlug } from '../../../core/services/bonus.service';
import { MySalary, PayrollService } from '../../../core/services/payroll.service';
import { currentMonth, dayLabel, groupWeeks, mondayOf, shiftMonth, shortDay, todayKey } from '../../../core/bonus-utils';
import { formatPkr, formatTime, humanizeEnum } from '../../../core/format-utils';
import { apiErrorMessage } from '../../../core/api';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { Modal } from '../../../shared/ui/modal';
import { SkeletonRows } from '../../../shared/ui/ui';

type PayFilter = 'all' | 'paid' | 'unpaid';
type WeekStatus = 'paid' | 'late' | 'due' | 'none';

/** The signed-in salesperson's (Retention, Closer or Junior Closer) own pay statement, attendance and daily/monthly bonus for a month. */
@Component({
  selector: 'app-retention-bonus',
  imports: [SkeletonRows, Modal],
  styles: `
    .bn { display: flex; flex-direction: column; gap: 24px; font-variant-numeric: tabular-nums; }
    .bn button { font-family: inherit; cursor: pointer; }
    .bn button:focus-visible { outline: 2px solid #b1953a; outline-offset: 2px; }
    .bn h2 { margin: 0; font-size: 16px; font-weight: 600; }
    .bn-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; }
    .bn-title { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 700; letter-spacing: -0.02em; }
    .bn-id { display: flex; align-items: center; gap: 14px; }
    .bn-monkey { width: 56px; height: 56px; flex: none; animation: bn-bob 3s ease-in-out infinite; transform-origin: 50% 100%; }
    @keyframes bn-bob { 0%, 100% { transform: translateY(2px) rotate(-4deg); } 50% { transform: translateY(-2px) rotate(4deg); } }
    @media (prefers-reduced-motion: reduce) { .bn-monkey { animation: none; } }
    .bn-month { display: flex; align-items: center; gap: 4px; padding: 4px; background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; }
    .bn-month button { width: 44px; height: 40px; border: 0; border-radius: 8px; background: transparent; color: #0a0a0a; display: flex; align-items: center; justify-content: center; }
    .bn-month button:disabled { color: #b4b4ba; cursor: default; }
    .bn-month span { min-width: 124px; text-align: center; font-weight: 600; }
    .bn-row { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
    .bn-card { background: #fff; border: 1px solid #e4e4e7; border-radius: 16px; min-width: 0; box-sizing: border-box; }
    .bn-hero { flex: 1.35 1 420px; min-width: 0; box-sizing: border-box; padding: 28px; border-radius: 16px; background: #0a0a0a; color: #fff; display: flex; flex-direction: column; justify-content: space-between; gap: 28px; align-self: stretch; }
    .bn-hero h2 { font-size: 14px; font-weight: 500; color: #c9c9ce; }
    .bn-big { margin-top: 6px; font-size: clamp(34px, 5vw, 48px); line-height: 1.1; font-weight: 700; letter-spacing: -0.03em; color: #e3c25f; }
    .bn-delta { margin-top: 6px; font-size: 13px; font-weight: 600; color: #c9c9ce; }
    .bn-splitbar { display: flex; gap: 3px; height: 10px; }
    .bn-splitbar > div:first-child { background: #d3b34e; border-radius: 5px 2px 2px 5px; }
    .bn-splitbar > div:last-child { background: #fff; border-radius: 2px 5px 5px 2px; }
    .bn-splitbar > div:only-child { border-radius: 5px; }
    .bn-legend { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; margin-top: 14px; }
    .bn-legend span { font-weight: 500; }
    .bn-legend b { display: block; font-size: 18px; font-weight: 600; color: #fff; }
    .bn-pay { flex: 1 1 340px; padding: 24px 28px 12px; }
    .bn-pay h2 { margin-bottom: 8px; }
    .bn-pay-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; border-bottom: 1px solid #ececef; }
    .bn-pay-row:last-child { border-bottom: 0; }
    .bn-pay-row strong { display: block; font-weight: 600; }
    .bn-pay-row small { font-size: 13px; color: #5f5f66; }
    .bn-pay-row .amt { font-size: 18px; font-weight: 600; white-space: nowrap; }
    .bn-late { color: #a3241c; }
    .bn-stats { display: flex; flex-wrap: wrap; gap: 20px 40px; padding: 24px 28px; border-bottom: 1px solid #ececef; }
    .bn-stat { flex: 1 1 120px; }
    .bn-stat span { font-size: 13px; color: #5f5f66; }
    .bn-stat b { display: block; font-size: 24px; line-height: 1.3; font-weight: 700; }
    .bn-stat small { display: block; font-size: 13px; color: #5f5f66; }
    .bn-chartwrap { padding: 24px 28px; }
    .bn-chartwrap h2 { margin-bottom: 20px; }
    .bn-chart { display: flex; gap: clamp(8px, 2.4vw, 32px); }
    .bn-wk { min-width: 0; display: flex; gap: clamp(2px, 0.6vw, 8px); }
    .bn-col { flex: 1 1 0; min-width: 0; padding: 0; border: 0; background: none; text-align: center; font: inherit; }
    .bn-col .well { height: 144px; display: flex; flex-direction: column; justify-content: flex-end; gap: 4px; border-bottom: 1px solid #d4d4d8; }
    .bn-col .v { font-size: 13px; font-weight: 600; }
    .bn-col .bar { background: #0a0a0a; border-radius: 5px 5px 0 0; }
    .bn-col.best .bar { background: #c4a544; }
    .bn-col .d { margin-top: 6px; font-size: 12px; color: #5f5f66; }
    .bn-daily { flex: 1.35 1 420px; overflow: hidden; }
    .bn-dhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 20px 28px; }
    .bn-seg { display: flex; gap: 2px; padding: 3px; border: 1px solid #e4e4e7; border-radius: 11px; }
    .bn-seg button { min-height: 38px; padding: 0 14px; border: 0; border-radius: 8px; background: transparent; color: #5f5f66; font-size: 13px; font-weight: 600; }
    .bn-seg button.on { background: #0a0a0a; color: #e3c25f; }
    .bn-week { border-top: 1px solid #ececef; }
    .bn-wbtn { width: 100%; box-sizing: border-box; min-height: 72px; padding: 14px 28px; border: 0; background: #fff; color: #0a0a0a; font-size: 14px; text-align: left; display: flex; align-items: center; gap: 16px; }
    .bn-wbtn .l { flex: 1 1 0; min-width: 0; }
    .bn-wbtn .l b { display: block; font-weight: 600; }
    .bn-wbtn .l small { display: block; font-size: 13px; color: #5f5f66; }
    .bn-wbtn .r { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px 16px; }
    .bn-chip { padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .bn-chip.paid { background: #0a0a0a; color: #e3c25f; }
    .bn-chip.late { background: #fdf0ef; color: #a3241c; }
    .bn-chip.due { background: #f0f0f2; color: #4a4a50; }
    .bn-wamt { min-width: 88px; text-align: right; font-size: 15px; font-weight: 600; white-space: nowrap; }
    .bn-chev { flex: none; transition: transform 0.15s; }
    .bn-chev.open { transform: rotate(180deg); }
    .bn-days { padding: 0 28px 16px; }
    .bn table th, .bn table td { text-transform: none; letter-spacing: 0; font-size: inherit; background: transparent; }
    .bn table thead th { font-size: 13px; }
    .bn-days table { width: 100%; border-collapse: separate; border-spacing: 0; background: #fafafa; border-radius: 10px; overflow: clip; font-size: 14px; }
    .bn-days th, .bn-days td { padding: 10px 16px; text-align: right; border-bottom: 1px solid #ececef; }
    .bn-days thead th { font-size: 13px; font-weight: 500; color: #5f5f66; border-bottom-color: #e4e4e7; }
    .bn-days .l { text-align: left; font-weight: 500; }
    .bn-days td.amt { font-weight: 600; }
    .bn-days tbody tr { cursor: pointer; }
    .bn-days tbody tr:hover td, .bn-days tbody tr:hover th { background: #f4f4f5; }
    .bn-days tbody tr:last-child th, .bn-days tbody tr:last-child td { border-bottom: 0; }
    .bn-tag { margin-left: 8px; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #f3ead0; color: #5c4a12; }
    .bn-sum { display: flex; justify-content: space-between; gap: 16px; padding: 18px 62px 18px 28px; border-top: 1px solid #d4d4d8; background: #fcfcfc; font-size: 15px; font-weight: 700; }
    .bn-empty { padding: 20px 28px; border-top: 1px solid #ececef; color: #5f5f66; }
    .bn-monthly { flex: 1 1 340px; padding: 20px 28px 8px; }
    .bn-mrow { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: 16px; }
    .bn-mrow .c { color: #5f5f66; }
    .bn-mrow .c strong { color: #0a0a0a; font-size: 18px; }
    .bn-goalbar { display: flex; gap: 3px; height: 10px; margin-top: 8px; }
    .bn-goalbar > div:first-child { background: #0a0a0a; border-radius: 5px 2px 2px 5px; }
    .bn-goalbar > div.gold { background: #c4a544; border-radius: 2px 5px 5px 2px; }
    .bn-goalbar > div.rest { background: #e4e4e7; border-radius: 2px 5px 5px 2px; }
    .bn-goalbar > div:only-child { border-radius: 5px; }
    .bn-goalcap { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; font-size: 13px; color: #5f5f66; }
    .bn-plans { width: 100%; margin: 16px 0; border-collapse: collapse; font-size: 14px; }
    .bn-plans th, .bn-plans td { padding: 12px 0; text-align: right; border-bottom: 1px solid #ececef; }
    .bn-plans th:first-child { text-align: left; font-weight: 500; }
    .bn-plans thead th { padding: 8px 0; font-size: 13px; font-weight: 500; color: #5f5f66; border-bottom-color: #e4e4e7; }
    .bn-plans td.amt { font-weight: 600; }
    .bn-plans tr.bn-nop th, .bn-plans tr.bn-nop td { color: #6b5512; }
    .bn-plans tbody tr:last-child th, .bn-plans tbody tr:last-child td { border-bottom: 0; }
    .bn-plans tfoot th, .bn-plans tfoot td { padding: 16px 0; font-size: 15px; font-weight: 700; border-top: 1px solid #d4d4d8; border-bottom: 0; }
    .bn-sal { flex: 1.35 1 420px; padding: 20px 28px 16px; }
    .bn-sal-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px 16px; margin-bottom: 8px; }
    .bn-sal-head small { font-size: 13px; color: #5f5f66; }
    .bn-att { flex: 1 1 340px; align-self: stretch; padding: 20px 28px 16px; }
    .bn-att h2 { margin-bottom: 14px; }
    .bn-ln { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; font-size: 14px; border-bottom: 1px solid #ececef; }
    .bn-ln span { color: #4a4a50; }
    .bn-ln b { font-weight: 600; white-space: nowrap; }
    .bn-ln.total { margin-top: 2px; padding-top: 14px; border-top: 1px solid #d4d4d8; border-bottom: 0; font-size: 15px; }
    .bn-ln.total span, .bn-ln.total b { color: #0a0a0a; font-weight: 700; }
    .bn .neg { color: #a3241c; }
    .bn .pos { color: #15803d; }
    .bn-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 6px; }
    .bn-kpi { padding: 12px; border-radius: 12px; background: #fafafa; border: 1px solid #ececef; }
    .bn-kpi b { display: block; font-size: 22px; font-weight: 700; }
    .bn-kpi span { font-size: 12px; color: #5f5f66; }
    .bn-kpi.hot { background: #fdf6e3; border-color: #f0dfa8; }
    .bn-flags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
    .bn-flag { padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #fdf0ef; color: #a3241c; }
    .bn-adj-h { margin-top: 20px; }
    .bn-att .bn-adj-h:first-child { margin-top: 0; }
    .bn-adj { display: flex; gap: 16px; padding: 10px 0; font-size: 14px; border-bottom: 1px solid #ececef; }
    .bn-adj:last-child { border-bottom: 0; }
    .bn-adj strong { min-width: 96px; font-weight: 600; white-space: nowrap; }
    .bn-adj span { flex: 1; min-width: 0; color: #4a4a50; }
    .bn-adj small { display: block; font-size: 12px; color: #5f5f66; }
    .bn-leads { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .bn-leads li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--gray-100); }
    .bn-leads li:last-child { border-bottom: 0; }
    .bn-leads b { display: block; font-size: 14px; }
    .bn-leads small { font-size: 12px; color: var(--gray-500); }
  `,
  template: `
    <div class="page bn">
      <div class="bn-head">
        <div class="bn-id">
          <svg class="bn-monkey" viewBox="0 0 100 100" aria-hidden="true">
            <path d="M16 46 14 10 42 26z" fill="#f59e42" /><path d="M21 38 20 20 34 28z" fill="#f4a8b8" />
            <path d="M84 46 86 10 58 26z" fill="#f59e42" /><path d="M79 38 80 20 66 28z" fill="#f4a8b8" />
            <ellipse cx="50" cy="58" rx="38" ry="34" fill="#f59e42" />
            <path d="M44 26h-3M50 24v5M56 26h3" stroke="#c76f14" stroke-width="3" stroke-linecap="round" />
            <ellipse cx="50" cy="70" rx="18" ry="13" fill="#fff4e6" />
            <path d="M52 62h-4l2 3z" fill="#e0607e" stroke="#e0607e" stroke-width="2" stroke-linejoin="round" />
            <path d="M6 60l20 3M6 70l20-1M94 60 74 63M94 70l-20-1" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity="0.85" />
            @switch (mood()) {
              @case ('happy') {
                <path d="M28 52q6-8 12 0M60 52q6-8 12 0" stroke="#1a1a1a" stroke-width="3.2" fill="none" stroke-linecap="round" />
                <path d="M42 70q8 12 16 0z" fill="#7a1f1f" stroke="#4a2c14" stroke-width="2" stroke-linejoin="round" />
              }
              @case ('sleepy') {
                <path d="M28 54h12M60 54h12" stroke="#1a1a1a" stroke-width="3.2" stroke-linecap="round" />
                <path d="M43 70q3 3 7 0q4 3 7 0" stroke="#4a2c14" stroke-width="2.2" fill="none" stroke-linecap="round" />
              }
              @default {
                <ellipse cx="34" cy="52" rx="5" ry="6" fill="#1a1a1a" /><ellipse cx="66" cy="52" rx="5" ry="6" fill="#1a1a1a" />
                <circle cx="35.6" cy="49.8" r="1.8" fill="#fff" /><circle cx="67.6" cy="49.8" r="1.8" fill="#fff" />
                <path d="M43 70q3 4 7 0q4 4 7 0" stroke="#4a2c14" stroke-width="2.2" fill="none" stroke-linecap="round" />
              }
            }
          </svg>
          <h1 class="bn-title">Bonus and Salary</h1>
        </div>
        <div class="bn-month" role="group" aria-label="Month">
          <button type="button" aria-label="Previous month" (click)="shift(-1)"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4 6 9l5 5" /></svg></button>
          <span>{{ monthName() }}</span>
          <button type="button" aria-label="Next month" [disabled]="month() >= thisMonth" (click)="shift(1)"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4 5 5-5 5" /></svg></button>
        </div>
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      @if (loading()) {
        <app-skeleton-rows [count]="4" />
      } @else if (me(); as p) {
        <div class="bn-row">
          <section class="bn-hero" aria-label="Total this month">
            <div>
              <h2>Total this month</h2>
              <div class="bn-big">{{ pkr(p.total) }}</div>
              @if (delta(); as d) {
                <div class="bn-delta">{{ d }}</div>
              }
            </div>
            <div>
              @if (p.total > 0) {
                <div class="bn-splitbar" aria-hidden="true">
                  @if (p.monthly.total > 0) { <div [style.flex]="p.monthly.total + ' 1 0'"></div> }
                  @if (hasDaily() && p.dailyTotal > 0) { <div [style.flex]="p.dailyTotal + ' 1 0'"></div> }
                </div>
              }
              <div class="bn-legend">
                <div><span style="color: #d3b34e">Monthly bonus</span><b>{{ pkr(p.monthly.total) }}</b></div>
                @if (hasDaily()) {
                  <div><span>Daily bonus</span><b>{{ pkr(p.dailyTotal) }}</b></div>
                }
              </div>
            </div>
          </section>

          @if (hasDaily()) {
            <section class="bn-card bn-pay" aria-label="Daily bonus payouts">
              <h2>Daily bonus payouts</h2>
              @if (payouts().late; as x) {
                <div class="bn-pay-row"><div><strong class="bn-late">Past due</strong><small>Was due {{ label(x.day) }}</small></div><div class="amt">{{ pkr(x.amount) }}</div></div>
              }
              @if (payouts().next; as x) {
                <div class="bn-pay-row"><div><strong>Next payout</strong><small>{{ label(x.day) }}</small></div><div class="amt">{{ pkr(x.amount) }}</div></div>
              }
              @if (payouts().paid; as x) {
                <div class="bn-pay-row"><div><strong>Paid so far</strong><small>{{ label(x.day) }}</small></div><div class="amt">{{ pkr(x.amount) }}</div></div>
              }
              @if (!payouts().late && !payouts().next && !payouts().paid) {
                <div class="bn-pay-row"><div><small>No payouts yet</small></div></div>
              }
            </section>
          }
        </div>

        @if (salary(); as sl) {
          <div class="bn-row">
            <section class="bn-card bn-sal" aria-label="Pay statement">
              <div class="bn-sal-head">
                <h2>Pay statement</h2>
                <small>Report {{ label(sl.reportReadyOn) }} · Paid {{ label(sl.paidOn) }}</small>
              </div>
              @if (sl.pay.salary; as s) {
                <div class="bn-ln"><span>Basic salary</span><b>{{ pkr(s.basic) }}</b></div>
                <div class="bn-ln"><span>Leave deduction</span><b [class.neg]="s.leaveDeduction">{{ s.leaveDeduction ? '− ' + pkr(s.leaveDeduction) : pkr(0) }}</b></div>
                <div class="bn-ln"><span>Late deduction</span><b [class.neg]="s.lateDeduction">{{ s.lateDeduction ? '− ' + pkr(s.lateDeduction) : pkr(0) }}</b></div>
                <div class="bn-ln"><span>Punctuality bonus</span><b [class.pos]="s.punctualityBonus" [class.neg]="s.punctualityLost">{{ s.punctualityLost ? 'Lost ' + pkr(s.punctualityLost) : '+ ' + pkr(s.punctualityBonus) }}</b></div>
              } @else {
                <div class="bn-ln"><span>Basic salary</span><b class="neg">Not set</b></div>
              }
              <div class="bn-ln"><span>Adjustments</span><b [class.neg]="sl.pay.adjustmentTotal < 0" [class.pos]="sl.pay.adjustmentTotal > 0">{{ signed(sl.pay.adjustmentTotal) }}</b></div>
              <div class="bn-ln"><span>Monthly bonus</span><b>+ {{ pkr(sl.sheet.commission) }}</b></div>
              @if (hasDaily()) {
                <div class="bn-ln"><span>Daily bonus</span><b>+ {{ pkr(sl.sheet.dailyBonus) }}</b></div>
              }
              <div class="bn-ln total"><span>Gross salary</span><b>{{ pkr(sl.sheet.gross) }}</b></div>
            </section>

            @if (sl.pay.salary || sl.pay.adjustments.length) {
              <section class="bn-card bn-att" aria-label="Attendance">
                @if (sl.pay.salary; as s) {
                  <h2>Attendance</h2>
                  <div class="bn-kpis">
                    <div class="bn-kpi" [class.hot]="s.fullLeaves"><b>{{ s.fullLeaves }}</b><span>Full leaves · {{ s.paidFullDays }} paid</span></div>
                    <div class="bn-kpi" [class.hot]="s.halfLeaves"><b>{{ s.halfLeaves }}</b><span>Half leaves · {{ s.paidHalfDays }} paid</span></div>
                    <div class="bn-kpi" [class.hot]="s.lateLogins"><b>{{ s.lateLogins }}</b><span>Late · {{ s.coveredLates }} allowed</span></div>
                  </div>
                  <div class="bn-ln"><span>Late minutes charged</span><b>{{ s.chargedLateMinutes }} of {{ s.lateMinutes }}</b></div>
                  <div class="bn-ln"><span>Daily rate</span><b>{{ pkr(s.dailyRate) }}</b></div>
                  <div class="bn-ln"><span>Per minute</span><b>{{ pkr(s.minuteRate) }}</b></div>
                  @if (s.punctualityTriggers.length) {
                    <div class="bn-flags">
                      @for (t of s.punctualityTriggers; track t) { <span class="bn-flag">{{ t }}</span> }
                    </div>
                  }
                }
                @if (sl.pay.adjustments.length) {
                  <h2 class="bn-adj-h">Adjustments</h2>
                  @for (a of sl.pay.adjustments; track a.id) {
                    <div class="bn-adj">
                      <strong [class.neg]="a.amount < 0" [class.pos]="a.amount > 0">{{ signed(a.amount) }}</strong>
                      <span>{{ a.reason }}<small>{{ when(a.createdAt) }}</small></span>
                    </div>
                  }
                }
              </section>
            }
          </div>
        }

        @if (hasDaily()) {
          <section class="bn-card" aria-label="Approvals">
            <div class="bn-stats">
              <div class="bn-stat"><span>Approvals</span><b>{{ p.monthly.count }}</b></div>
              <div class="bn-stat"><span>Best day</span><b>{{ best()?.count ?? 0 }}</b>@if (best(); as b) { <small>{{ label(b.day) }}</small> }</div>
              <div class="bn-stat"><span>Average per active day</span><b>{{ avgDay() }}</b><small>{{ p.days.length }} active days</small></div>
              <div class="bn-stat"><span>Pending</span><b>{{ p.pending ?? 0 }}</b></div>
              <div class="bn-stat"><span>Charged back</span><b>{{ p.chargedBack }}</b></div>
            </div>
            <div class="bn-chartwrap">
              <h2>Approvals by day</h2>
              <div class="bn-chart">
                @for (w of chart(); track w.key) {
                  <div class="bn-wk" [style.flex]="w.cols.length + ' 1 0'">
                    @for (c of w.cols; track c.day) {
                      <button type="button" class="bn-col" [class.best]="c.best" [title]="label(c.day) + ' · ' + c.count + ' approvals · ' + pkr(c.bonus)" (click)="openDay(c.day)">
                        <div class="well"><span class="v">{{ c.count || '' }}</span><div class="bar" [style.height.px]="c.count * 19"></div></div>
                        <div class="d">{{ c.dom }}</div>
                      </button>
                    }
                  </div>
                }
              </div>
            </div>
          </section>
        } @else {
          <section class="bn-card" aria-label="Approvals">
            <div class="bn-stats" style="border-bottom: 0">
              <div class="bn-stat"><span>Approvals</span><b>{{ p.monthly.count }}</b></div>
              <div class="bn-stat"><span>Pending</span><b>{{ p.pending ?? 0 }}</b></div>
              <div class="bn-stat"><span>Charged back</span><b>{{ p.chargedBack }}</b></div>
            </div>
          </section>
        }

        <div class="bn-row">
          @if (hasDaily()) {
            <section class="bn-card bn-daily" aria-label="Daily bonus">
              <div class="bn-dhead">
                <h2>Daily bonus</h2>
                <div class="bn-seg" role="group" aria-label="Filter weeks">
                  @for (f of payFilters; track f.key) { <button type="button" [attr.aria-pressed]="weekPay() === f.key" [class.on]="weekPay() === f.key" (click)="weekPay.set(f.key)">{{ f.label }}</button> }
                </div>
              </div>
              @for (w of shownWeeks(); track w.payoutDay) {
                <div class="bn-week">
                  <button type="button" class="bn-wbtn" [attr.aria-expanded]="isOpen(w.payoutDay)" (click)="toggle(w.payoutDay)">
                    <span class="l"><b>{{ short(w.weekStart) }} – {{ short(w.weekEnd) }}</b><small>{{ w.count }} approvals</small></span>
                    <span class="r">
                      @if (w.chip) { <span class="bn-chip" [class]="'bn-chip ' + w.status">{{ w.chip }}</span> }
                      <span class="bn-wamt">{{ pkr(w.bonus) }}</span>
                    </span>
                    <svg class="bn-chev" [class.open]="isOpen(w.payoutDay)" aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#5f5f66" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 7 5 5 5-5" /></svg>
                  </button>
                  @if (isOpen(w.payoutDay)) {
                    <div class="bn-days">
                      <table>
                        <thead><tr><th scope="col" class="l">Submitted</th><th scope="col">Approvals</th><th scope="col">Bonus</th></tr></thead>
                        <tbody>
                          @for (d of w.days; track d.day) {
                            <tr (click)="openDay(d.day)">
                              <th scope="row" class="l">{{ label(d.day) }}@if (d.special) { <span class="bn-tag">Special</span> }</th>
                              <td>{{ d.count }}</td>
                              <td class="amt">{{ num(d.bonus) }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  }
                </div>
              } @empty {
                <div class="bn-empty">No approvals yet</div>
              }
              @if (shownWeeks().length) {
                <div class="bn-sum"><span>{{ sumLabel() }}</span><span>{{ pkr(weeksSum()) }}</span></div>
              }
            </section>
          }

          <section class="bn-card bn-monthly" aria-label="Monthly bonus">
            <h2>Monthly bonus</h2>
            <div class="bn-mrow">
              <span style="font-weight: 600">{{ p.monthly.count >= rules().monthlyThreshold ? 'Goal reached' : 'Goal not reached' }}</span>
              <span class="c"><strong>{{ p.monthly.count }}</strong> of {{ rules().monthlyThreshold }} approvals</span>
            </div>
            <div class="bn-goalbar" aria-hidden="true">
              @if (p.monthly.count >= rules().monthlyThreshold) {
                <div [style.flex]="rules().monthlyThreshold + ' 1 0'"></div>
                @if (p.monthly.count > rules().monthlyThreshold) { <div class="gold" [style.flex]="(p.monthly.count - rules().monthlyThreshold) + ' 1 0'"></div> }
              } @else {
                @if (p.monthly.count > 0) { <div [style.flex]="p.monthly.count + ' 1 0'"></div> }
                <div class="rest" [style.flex]="(rules().monthlyThreshold - p.monthly.count) + ' 1 0'"></div>
              }
            </div>
            <div class="bn-goalcap">
              <span>Goal {{ rules().monthlyThreshold }}</span>
              <span>{{ goalCaption() }}</span>
            </div>
            <table class="bn-plans">
              <thead><tr><th scope="col">Plan</th><th scope="col">Approvals</th><th scope="col">Bonus, PKR</th></tr></thead>
              <tbody>
                <tr><th scope="row">Level</th><td>{{ p.monthly.extra.level }}</td><td class="amt">{{ num(p.monthly.extra.level * rules().levelRate) }}</td></tr>
                <tr><th scope="row">Graded</th><td>{{ p.monthly.extra.graded }}</td><td class="amt">{{ num(p.monthly.extra.graded * rules().gradedRate) }}</td></tr>
                <tr><th scope="row">Modified</th><td>{{ p.monthly.extra.modified }}</td><td class="amt">{{ num(p.monthly.extra.modified * rules().modifiedRate) }}</td></tr>
                <tr><th scope="row">GI</th><td>{{ p.monthly.extra.gi }}</td><td class="amt">{{ num(p.monthly.extra.gi * rules().giRate) }}</td></tr>
                @if (p.monthly.extra.unclassified) {
                  <tr class="bn-nop"><th scope="row">No plan type</th><td>{{ p.monthly.extra.unclassified }}</td><td class="amt">0</td></tr>
                }
                <tr><th scope="row">Goal bonus</th><td></td><td class="amt">{{ num(p.monthly.base) }}</td></tr>
              </tbody>
              <tfoot><tr><th scope="row">Total</th><td>{{ extraCount() }}</td><td>{{ num(p.monthly.total) }}</td></tr></tfoot>
            </table>
          </section>
        </div>
      }
    </div>
    @if (openedDay(); as day) {
      <app-modal [title]="label(day)" [subtitle]="dayLoading() ? '' : dayLeads().length + ' leads'" (close)="openedDay.set(null)">
        @if (dayLoading()) {
          <app-skeleton-rows [count]="3" />
        } @else {
          <ul class="bn-leads">
            @for (l of dayLeads(); track l.id) {
              <li>
                <div><b>{{ l.customerName }}</b><small>{{ time(l.submittedAt) }}{{ l.planType ? ' · ' + humanize(l.planType) : '' }}</small></div>
                <span class="pill" [class.active]="l.outcome === 'APPROVED'">{{ humanize(l.outcome) }}</span>
              </li>
            } @empty {
              <li>No leads</li>
            }
          </ul>
        }
      </app-modal>
    }
  `,
})
export class RetentionBonus implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly bonuses = inject(BonusService);
  private readonly auth = inject(AuthService);
  private readonly payroll = inject(PayrollService);
  private readonly slug: BonusSlug = this.auth.role() === 'CLOSER' ? 'closer' : this.auth.role() === 'JUNIOR_CLOSER' ? 'junior-closer' : 'retention';

  /** Only Retention has daily tiers; Closers and Junior Closers are paid monthly. */
  readonly hasDaily = () => this.slug === 'retention';
  readonly schedule = signal<{ reportReadyOn: string; paidOn: string } | null>(null);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  });
  readonly me = signal<BonusPersonRow | null>(null);
  readonly rules = signal<BonusRules>({
    monthlyThreshold: 15, monthlyBase: 0, daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0, levelRate: 0, gradedRate: 0, modifiedRate: 0, giRate: 0,
  });
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly weeklyPaid = signal<{ payoutDay: string; amount: number }[]>([]);
  readonly weekPaid = (payoutDay: string) => this.weeklyPaid().find((p) => p.payoutDay === payoutDay) ?? null;
  readonly weeks = computed(() => groupWeeks(this.me()?.days ?? []));
  readonly mood = computed(() => {
    const c = this.me()?.monthly.count ?? 0;
    return c === 0 ? 'sleepy' : c >= this.rules().monthlyThreshold ? 'happy' : 'neutral';
  });
  readonly goalCaption = computed(() => {
    const t = this.rules().monthlyThreshold;
    const c = this.me()?.monthly.count ?? 0;
    return c >= t ? `${c - t} above goal` : `${t - c} to go`;
  });
  readonly extraCount = computed(() => {
    const e = this.me()?.monthly.extra;
    return e ? e.level + e.graded + e.modified + e.gi + e.unclassified : 0;
  });
  readonly payFilters: { key: PayFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'paid', label: 'Paid' },
    { key: 'unpaid', label: 'Unpaid' },
  ];
  readonly weekPay = signal<PayFilter>('all');
  readonly prevTotal = signal<number | null>(null);

  /** Each Mon–Sat week with its status chip and the days inside it. */
  readonly weekRows = computed(() => {
    const today = todayKey();
    const days = this.me()?.days ?? [];
    return this.weeks().map((w) => {
      const paid = !!this.weekPaid(w.payoutDay);
      const status: WeekStatus = paid ? 'paid' : w.bonus <= 0 ? 'none' : w.payoutDay < today ? 'late' : 'due';
      const chip = status === 'paid' ? `Paid ${shortDay(w.payoutDay)}` : status === 'late' ? `Past due ${shortDay(w.payoutDay)}` : status === 'due' ? `Due ${shortDay(w.payoutDay)}` : '';
      return { ...w, status, chip, days: days.filter((d) => d.payoutDay === w.payoutDay) };
    });
  });
  readonly shownWeeks = computed(() => {
    const f = this.weekPay();
    return this.weekRows().filter((w) => f === 'all' || (f === 'paid' ? w.status === 'paid' : w.status === 'late' || w.status === 'due'));
  });
  readonly weeksSum = computed(() => this.shownWeeks().reduce((a, w) => a + w.bonus, 0));
  readonly sumLabel = computed(() => (this.weekPay() === 'all' ? 'Total' : `Total ${this.weekPay()}`));

  /** Past due / next / paid summary for the payouts card. */
  readonly payouts = computed(() => {
    const rows = this.weekRows();
    const late = rows.filter((w) => w.status === 'late');
    const next = rows.find((w) => w.status === 'due');
    const paid = this.weeklyPaid().filter((p) => rows.some((w) => w.payoutDay === p.payoutDay));
    const lastPaid = paid.map((p) => p.payoutDay).sort().at(-1);
    return {
      late: late.length ? { day: late[0].payoutDay, amount: late.reduce((a, w) => a + w.bonus, 0) } : null,
      next: next ? { day: next.payoutDay, amount: next.bonus } : null,
      paid: lastPaid ? { day: lastPaid, amount: paid.reduce((a, p) => a + p.amount, 0) } : null,
    };
  });

  /** Which weeks are expanded; until the person toggles one, the first past-due (else next due) week is open. */
  private readonly openWeeks = signal<Set<string> | null>(null);
  readonly isOpen = (payoutDay: string) => {
    const set = this.openWeeks();
    if (set) return set.has(payoutDay);
    const rows = this.weekRows();
    return (rows.find((w) => w.status === 'late') ?? rows.find((w) => w.status === 'due'))?.payoutDay === payoutDay;
  };
  toggle(payoutDay: string): void {
    const set = new Set(this.openWeeks() ?? this.weekRows().filter((w) => this.isOpen(w.payoutDay)).map((w) => w.payoutDay));
    if (!set.delete(payoutDay)) set.add(payoutDay);
    this.openWeeks.set(set);
  }

  readonly best = computed(() => (this.me()?.days ?? []).reduce<BonusDayRow | null>((m, d) => (!m || d.count > m.count ? d : m), null));
  readonly avgDay = computed(() => {
    const days = this.me()?.days ?? [];
    return days.length ? (days.reduce((n, d) => n + d.count, 0) / days.length).toFixed(1) : '0';
  });
  readonly delta = computed(() => {
    const prev = this.prevTotal();
    const cur = this.me()?.total ?? 0;
    if (prev === null || (prev === 0 && cur === 0)) return '';
    if (prev === 0) return 'New this month';
    const pct = Math.round(((cur - prev) / prev) * 100);
    return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last month`;
  });
  /** One bar per Mon–Sat day of the month (Sundays are never a bonus day), grouped by week. */
  readonly chart = computed(() => {
    const byDay = new Map((this.me()?.days ?? []).map((d) => [d.day, d]));
    const [y, m] = this.month().split('-').map(Number);
    const today = todayKey();
    const top = this.best()?.day;
    const weeks = new Map<string, { day: string; dom: string; count: number; bonus: number; best: boolean }[]>();
    for (let i = 1; i <= new Date(y, m, 0).getDate(); i++) {
      const day = `${this.month()}-${String(i).padStart(2, '0')}`;
      if (day > today || new Date(Date.UTC(y, m - 1, i)).getUTCDay() === 0) continue;
      const d = byDay.get(day);
      const key = mondayOf(day);
      weeks.set(key, [...(weeks.get(key) ?? []), { day, dom: String(i), count: d?.count ?? 0, bonus: d?.bonus ?? 0, best: day === top }]);
    }
    return [...weeks.entries()].map(([key, cols]) => ({ key, cols }));
  });
  readonly num = (n: number) => n.toLocaleString('en-US');
  readonly short = shortDay;
  readonly time = formatTime;
  readonly humanize = humanizeEnum;
  readonly openedDay = signal<string | null>(null);
  readonly dayLeads = signal<MyDayLead[]>([]);
  readonly dayLoading = signal(false);
  readonly pkr = formatPkr;
  readonly label = dayLabel;
  readonly salary = signal<MySalary | null>(null);
  readonly signed = (v: number) => (v === 0 ? formatPkr(0) : `${v > 0 ? '+ ' : '− '}${formatPkr(Math.abs(v))}`);
  readonly when = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    this.error.set(null);
    try {
      const [res, salary] = await Promise.all([
        this.bonuses.mine(this.slug, this.month()),
        this.payroll.mine(this.month()).catch(() => null),
      ]);
      this.salary.set(salary);
      this.rules.set(res.rules);
      this.me.set(res.me);
      this.weeklyPaid.set(res.weeklyPaid ?? []);
      this.schedule.set({ reportReadyOn: res.reportReadyOn, paidOn: res.paidOn });
      this.bonuses.mine(this.slug, shiftMonth(this.month(), -1)).then((r) => this.prevTotal.set(r.me.total), () => this.prevTotal.set(null));
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load your bonus.'));
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    this.openWeeks.set(null);
    this.weekPay.set('all');
    void this.refresh();
  }

  async openDay(day: string): Promise<void> {
    this.openedDay.set(day);
    this.dayLeads.set([]);
    this.dayLoading.set(true);
    try {
      this.dayLeads.set(await this.bonuses.myDay(this.slug, day));
    } catch (err) {
      this.openedDay.set(null);
      this.error.set(apiErrorMessage(err, 'Could not load that day.'));
    } finally {
      this.dayLoading.set(false);
    }
  }
}
