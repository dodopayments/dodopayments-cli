import { describe, expect, test } from 'bun:test';
import { APIConnectionError, AuthenticationError, InternalServerError, PermissionDeniedError } from 'dodopayments';
import { expiryWarning, isRefusal, keyDetails, type Me } from './me';

const NOW = new Date('2026-12-01T00:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function me(credential: Partial<Me['credential']> = {}): Me {
  return {
    business_id: 'bus_1',
    business_name: 'Acme',
    live_mode: false,
    credential: {
      type: 'api_key',
      id: 'key_1',
      name: 'CI',
      scopes: ['payments:read'],
      allowed_cidrs: [],
      created_at: '2026-06-01T00:00:00Z',
      expires_at: '2027-06-01T00:00:00Z',
      never_expires: false,
      ...credential,
    },
  };
}

/** A key that expires `ms` milliseconds after NOW. */
const expiringIn = (ms: number) =>
  me({ expires_at: new Date(NOW.getTime() + ms).toISOString() });

describe('keyDetails', () => {
  test('shows the business, the key name, the scopes and the expiry date', () => {
    expect(
      keyDetails(me({ scopes: ['payments:read', 'customers:read'] })),
    ).toEqual({
      Business: 'Acme (bus_1)',
      'Key name': 'CI',
      Scopes: 'payments:read, customers:read',
      Expires: '2027-06-01',
    });
  });

  test('shows the business ID of a business with no name', () => {
    expect(keyDetails({ ...me(), business_name: null }).Business).toBe('bus_1');
  });

  test('shows Never for a key that never expires', () => {
    expect(
      keyDetails(me({ expires_at: null, never_expires: true })).Expires,
    ).toBe('Never');
  });
});

describe('expiryWarning', () => {
  test('warns about a key that expires in less than 14 days', () => {
    expect(expiryWarning(expiringIn(14 * DAY_MS - 1), NOW)).toContain(
      'in 13 days, on 2026-12-14',
    );
  });

  test('does not warn about a key that expires in 14 days', () => {
    expect(expiryWarning(expiringIn(14 * DAY_MS), NOW)).toBeNull();
  });

  test('warns about a key that expires within a day', () => {
    expect(expiryWarning(expiringIn(DAY_MS / 2), NOW)).toContain(
      'in less than a day',
    );
  });

  test('does not warn about a key that never expires', () => {
    expect(
      expiryWarning(
        me({ expires_at: '2026-12-02T00:00:00Z', never_expires: true }),
        NOW,
      ),
    ).toBeNull();
  });
});

describe('isRefusal', () => {
  test('a 401 or a 403 is a refusal', () => {
    expect(isRefusal(new AuthenticationError(401, { message: 'x' }, 'x', new Headers()))).toBe(true);
    expect(isRefusal(new PermissionDeniedError(403, { message: 'x' }, 'x', new Headers()))).toBe(true);
  });
  test('a network error or a 5xx is not a refusal', () => {
    expect(isRefusal(new APIConnectionError({ message: 'down' }))).toBe(false);
    expect(isRefusal(new InternalServerError(500, { message: 'x' }, 'x', new Headers()))).toBe(false);
    expect(isRefusal(new Error('boom'))).toBe(false);
  });
});
