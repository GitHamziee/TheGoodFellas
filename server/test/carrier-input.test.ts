import { describe, expect, it } from 'vitest';
import { parseCarrierInput } from '../src/lib/carrier-input';

describe('parseCarrierInput', () => {
  it('requires a name', () => {
    expect(parseCarrierInput({ name: '  ' })).toHaveProperty('error');
  });

  it('trims text and keeps selections in canonical order', () => {
    expect(
      parseCarrierInput({
        name: ' Securico ',
        authorizationTypes: ['OTP', 'VOICE'],
        products: [{ heading: ' Preferred ', comment: ' Age 50-80 ' }],
      }),
    ).toMatchObject({
      value: {
        name: 'Securico',
        authorizationTypes: ['VOICE', 'OTP'],
        products: [{ heading: 'Preferred', comment: 'Age 50-80' }],
      },
    });
  });

  it('rejects a state that is both approved and denied', () => {
    expect(parseCarrierInput({ name: 'A', approvedStates: ['Texas'], deniedStates: ['Texas'] })).toHaveProperty('error');
  });

  it('rejects unknown options and headingless products', () => {
    expect(parseCarrierInput({ name: 'A', acceptedPayments: ['CASH'] })).toHaveProperty('error');
    expect(parseCarrierInput({ name: 'A', products: [{ heading: '', comment: 'x' }] })).toHaveProperty('error');
  });
});
