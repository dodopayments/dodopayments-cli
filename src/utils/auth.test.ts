import { afterEach, describe, expect, test } from 'bun:test';
import { envKeyMode, modeOfKey } from './auth';

describe('modeOfKey', () => {
  test('reads the mode from the dodo_test_ or dodo_live_ tag', () => {
    expect(modeOfKey('dodo_test_abc.secret')).toBe('test_mode');
    expect(modeOfKey('dodo_live_abc.secret')).toBe('live_mode');
  });

  test('gives null for an untagged legacy key', () => {
    expect(modeOfKey('abc.secret')).toBeNull();
  });
});

describe('envKeyMode', () => {
  const environment = process.env.DODO_PAYMENTS_ENVIRONMENT;
  afterEach(() => {
    if (environment === undefined) delete process.env.DODO_PAYMENTS_ENVIRONMENT;
    else process.env.DODO_PAYMENTS_ENVIRONMENT = environment;
  });

  test('the tag of the key comes before DODO_PAYMENTS_ENVIRONMENT', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'test_mode';
    expect(envKeyMode('dodo_live_abc.secret')).toBe('live_mode');
  });

  test('an untagged key takes DODO_PAYMENTS_ENVIRONMENT', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'live_mode';
    expect(envKeyMode('abc.secret')).toBe('live_mode');
  });

  test('an untagged key without DODO_PAYMENTS_ENVIRONMENT is a test mode key', () => {
    delete process.env.DODO_PAYMENTS_ENVIRONMENT;
    expect(envKeyMode('abc.secret')).toBe('test_mode');
  });
});
