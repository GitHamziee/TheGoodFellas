import prisma from '../lib/prisma';
import { parseCarrierInput } from '../lib/carrier-input';
import type { ServiceResult } from '../lib/service-result';

export function listCarriers() {
  return prisma.carrier.findMany({ orderBy: { name: 'asc' } });
}

async function nameTaken(name: string, exceptId?: string) {
  const match = await prisma.carrier.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return match !== null;
}

export async function createCarrier(body: Record<string, unknown>): Promise<ServiceResult<{ carrier: unknown }>> {
  const parsed = parseCarrierInput(body);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  if (await nameTaken(parsed.value.name)) return { error: 'A carrier with this name already exists', status: 409 };

  const carrier = await prisma.carrier.create({ data: parsed.value });
  return { data: { carrier } };
}

export async function updateCarrier(
  id: string,
  body: Record<string, unknown>,
): Promise<ServiceResult<{ carrier: unknown }>> {
  const parsed = parseCarrierInput(body);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  if (!(await prisma.carrier.findUnique({ where: { id }, select: { id: true } }))) {
    return { error: 'Carrier not found', status: 404 };
  }
  if (await nameTaken(parsed.value.name, id)) return { error: 'A carrier with this name already exists', status: 409 };

  const carrier = await prisma.carrier.update({ where: { id }, data: parsed.value });
  return { data: { carrier } };
}

export async function deleteCarrier(id: string): Promise<ServiceResult<{ id: string }>> {
  const { count } = await prisma.carrier.deleteMany({ where: { id } });
  if (!count) return { error: 'Carrier not found', status: 404 };
  return { data: { id } };
}
