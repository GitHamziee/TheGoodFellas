/** Option lists mirror server/src/lib/carrier-input.ts — keep both in sync. */
export const AUTHORIZATION_OPTIONS = [
  { value: 'VOICE', label: 'Voice Authorization' },
  { value: 'OTP', label: 'OTP' },
  { value: 'EMAIL_SIGNATURE', label: 'Email Signature' },
  { value: 'TEXT_SIGNATURE', label: 'Text Signature' },
] as const;

export const PAYMENT_OPTIONS = [
  { value: 'ROUTING_ACCOUNT', label: 'Routing and Account number' },
  { value: 'DIRECT_EXPRESS', label: 'Direct Express card' },
  { value: 'DEBIT_CARD', label: 'Debit card number' },
  { value: 'CREDIT_CARD', label: 'Credit card number' },
  { value: 'ONLINE_BANK', label: 'Online banks' },
] as const;

export interface CarrierProduct {
  heading: string;
  comment: string;
}

export interface CarrierInput {
  name: string;
  authorizationTypes: string[];
  approvedStates: string[];
  deniedStates: string[];
  products: CarrierProduct[];
  acceptedPayments: string[];
  notes: string;
}

export interface Carrier extends CarrierInput {
  id: string;
  updatedAt: string;
}

export interface Buyer {
  id: string;
  name: string;
  type: 'CLIENT' | 'EXTERNAL';
  /** Carrier names already on the buyer's account, offered as suggestions. */
  roster: string[];
  carriers: Carrier[];
}
