import prisma from './prisma';
import type { Prisma } from '@prisma/client';
import type { ServiceResult } from './service-result';

function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Serves the frozen report for (kind, month) if one exists; otherwise computes it live and, once
 * `reportReadyOn` has arrived, freezes it. Months not yet closed are always live. */
export async function frozenOrLive<T extends object>(
  kind: string,
  month: string,
  reportReadyOn: string,
  timeZone: string,
  compute: () => Promise<ServiceResult<T>>
): Promise<ServiceResult<T>> {
  const existing = await prisma.payrollSnapshot.findUnique({ where: { kind_month: { kind, month } }, select: { data: true } });
  if (existing) return { data: existing.data as T };
  const result = await compute();
  if ('error' in result) return result;
  if (todayIn(timeZone) >= reportReadyOn) {
    await prisma.payrollSnapshot
      .create({ data: { kind, month, data: result.data as unknown as Prisma.InputJsonValue } })
      .catch(() => undefined); // a concurrent request froze it first
  }
  return result;
}

/** Deletes the frozen copy so the next read recomputes (and refreezes) it. */
export async function reopenSnapshot(kind: string, month: unknown): Promise<ServiceResult<{ month: string }>> {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'month must be yyyy-mm', status: 400 };
  await prisma.payrollSnapshot.deleteMany({ where: { kind, month } });
  return { data: { month } };
}
