import prisma from '../lib/prisma';
import { parseCarrierInput } from '../lib/carrier-input';
import type { ServiceResult } from '../lib/service-result';

// Names and carriers only — a buyer's pricing must never reach this page.
const BUYER_SELECT = {
  id: true,
  name: true,
  carriers: true,
  buyerCarriers: { orderBy: { name: 'asc' } },
} as const;

/** Every buyer (CLIENT accounts and external clients alike) with their own carrier sheets. */
export async function listBuyers() {
  const [clients, externals] = await Promise.all([
    prisma.user.findMany({ where: { role: 'CLIENT' }, select: BUYER_SELECT }),
    prisma.externalClient.findMany({ select: BUYER_SELECT }),
  ]);
  return [
    ...clients.map((b) => ({ ...b, type: 'CLIENT' as const })),
    ...externals.map((b) => ({ ...b, type: 'EXTERNAL' as const })),
  ]
    .map(({ id, name, type, carriers, buyerCarriers }) => ({ id, name, type, roster: carriers, carriers: buyerCarriers }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

type Owner = { clientId: string } | { externalClientId: string };

/** Resolves the buyer a new sheet belongs to, from exactly one of the two ids. */
async function findOwner(body: Record<string, unknown>): Promise<Owner | null> {
  const { clientId, externalClientId } = body;
  if (typeof clientId === 'string' && externalClientId === undefined) {
    const found = await prisma.user.findFirst({ where: { id: clientId, role: 'CLIENT' }, select: { id: true } });
    return found && { clientId };
  }
  if (typeof externalClientId === 'string' && clientId === undefined) {
    const found = await prisma.externalClient.findUnique({ where: { id: externalClientId }, select: { id: true } });
    return found && { externalClientId };
  }
  return null;
}

async function nameTaken(owner: Owner, name: string, exceptId?: string) {
  const match = await prisma.buyerCarrier.findFirst({
    where: { ...owner, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return match !== null;
}

const DUPLICATE = { error: 'This buyer already has a carrier with this name', status: 409 };

export async function createCarrier(body: Record<string, unknown>): Promise<ServiceResult<{ carrier: unknown }>> {
  const parsed = parseCarrierInput(body);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  const owner = await findOwner(body);
  if (!owner) return { error: 'Buyer not found', status: 404 };
  if (await nameTaken(owner, parsed.value.name)) return DUPLICATE;

  const carrier = await prisma.buyerCarrier.create({ data: { ...parsed.value, ...owner } });
  return { data: { carrier } };
}

/** The buyer is fixed at creation — an update never moves a sheet to someone else. */
export async function updateCarrier(
  id: string,
  body: Record<string, unknown>,
): Promise<ServiceResult<{ carrier: unknown }>> {
  const parsed = parseCarrierInput(body);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  const existing = await prisma.buyerCarrier.findUnique({
    where: { id },
    select: { clientId: true, externalClientId: true },
  });
  if (!existing) return { error: 'Carrier not found', status: 404 };
  const owner: Owner = existing.clientId
    ? { clientId: existing.clientId }
    : { externalClientId: existing.externalClientId! };
  if (await nameTaken(owner, parsed.value.name, id)) return DUPLICATE;

  const carrier = await prisma.buyerCarrier.update({ where: { id }, data: parsed.value });
  return { data: { carrier } };
}

export async function deleteCarrier(id: string): Promise<ServiceResult<{ id: string }>> {
  const { count } = await prisma.buyerCarrier.deleteMany({ where: { id } });
  if (!count) return { error: 'Carrier not found', status: 404 };
  return { data: { id } };
}
