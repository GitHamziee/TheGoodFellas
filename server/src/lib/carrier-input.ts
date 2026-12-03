import { parseStates } from './client-coverage';

// Mirrored by client/src/app/core/models/carrier.model.ts — keep both in sync.
export const AUTHORIZATION_TYPES = ['VOICE', 'OTP', 'EMAIL_SIGNATURE', 'TEXT_SIGNATURE'] as const;
export const PAYMENT_TYPES = ['ROUTING_ACCOUNT', 'DIRECT_EXPRESS', 'DEBIT_CARD', 'CREDIT_CARD', 'ONLINE_BANK'] as const;

const MAX_NAME = 80;
const MAX_PRODUCTS = 30;
const MAX_HEADING = 120;
const MAX_COMMENT = 1000;
const MAX_NOTES = 4000;

export type CarrierProduct = { heading: string; comment: string };

export type CarrierData = {
  name: string;
  authorizationTypes: string[];
  approvedStates: string[];
  deniedStates: string[];
  products: CarrierProduct[];
  acceptedPayments: string[];
  notes: string;
};

function pick(raw: unknown, allowed: readonly string[]): string[] | null {
  if (!Array.isArray(raw) || raw.some((v) => !allowed.includes(v))) return null;
  // Stored in the canonical order, whatever order the boxes were ticked in.
  return allowed.filter((v) => raw.includes(v));
}

function parseProducts(raw: unknown): CarrierProduct[] | { error: string } {
  if (!Array.isArray(raw)) return { error: 'Products must be a list' };
  if (raw.length > MAX_PRODUCTS) return { error: `At most ${MAX_PRODUCTS} products` };

  const products: CarrierProduct[] = [];
  for (const item of raw) {
    const { heading, comment } = (item ?? {}) as Record<string, unknown>;
    if (typeof heading !== 'string' || !heading.trim()) return { error: 'Every product needs a heading' };
    if (comment !== undefined && typeof comment !== 'string') return { error: 'Invalid product comment' };
    const text = (comment ?? '').trim();
    if (heading.trim().length > MAX_HEADING || text.length > MAX_COMMENT) return { error: 'Product text is too long' };
    products.push({ heading: heading.trim(), comment: text });
  }
  return products;
}

/** Validates a whole carrier — the form always sends every field, so create and update share it. */
export function parseCarrierInput(body: Record<string, unknown>): { error: string } | { value: CarrierData } {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: 'Carrier name is required' };
  if (name.length > MAX_NAME) return { error: 'Carrier name is too long' };

  const authorizationTypes = pick(body.authorizationTypes ?? [], AUTHORIZATION_TYPES);
  if (!authorizationTypes) return { error: 'Invalid authorization type' };
  const acceptedPayments = pick(body.acceptedPayments ?? [], PAYMENT_TYPES);
  if (!acceptedPayments) return { error: 'Invalid payment type' };

  const approved = parseStates(body.approvedStates ?? []);
  const denied = parseStates(body.deniedStates ?? []);
  if (!approved || 'error' in approved) return { error: approved?.error ?? 'Invalid states' };
  if (!denied || 'error' in denied) return { error: denied?.error ?? 'Invalid states' };
  const both = approved.value.find((s) => denied.value.includes(s));
  if (both) return { error: `${both} cannot be both approved and denied` };

  const products = parseProducts(body.products ?? []);
  if ('error' in products) return products;

  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > MAX_NOTES) return { error: 'Notes are too long' };

  return {
    value: {
      name,
      authorizationTypes,
      approvedStates: approved.value,
      deniedStates: denied.value,
      products,
      acceptedPayments,
      notes,
    },
  };
}
