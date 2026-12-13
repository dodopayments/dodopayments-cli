import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fakeApi, recordingContext, type ApiReply } from '../../test-helpers';
import type { BlockVariant } from '../../tui/types';
import { configPath, resetConfig, saveConfig } from '../../utils/auth';
import { deleteStore } from '../../utils/oauth';
import { handleWhoami } from './index';

// scripts/test-preload.ts sets DODO_CONFIG_DIR to a temporary directory.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The `GET /me` body of a key that expires `days` days and an hour from now, or never. */
function meBody(days: number | null) {
  const expiresAt =
    days === null
      ? null
      : new Date(Date.now() + days * DAY_MS + 60 * 60 * 1000).toISOString();
  return {
    business_id: 'bus_1',
    business_name: 'Acme',
    live_mode: false,
    credential: {
      type: 'api_key',
      id: 'key_1',
      name: 'CI',
      scopes: ['payments:read', 'customers:read'],
      allowed_cidrs: [],
      created_at: '2026-06-01T00:00:00Z',
      expires_at: expiresAt,
      never_expires: expiresAt === null,
    },
  };
}

const details = (blocks: BlockVariant[]) =>
  blocks.flatMap((block) => (block.type === 'detail' ? [block.data] : []));
const infos = (blocks: BlockVariant[]) =>
  blocks.flatMap((block) => (block.type === 'info' ? [block.message] : []));
const errors = (blocks: BlockVariant[]) =>
  blocks.flatMap((block) => (block.type === 'error' ? [block.message] : []));

let api: ReturnType<typeof fakeApi> | undefined;
function serve(reply: ApiReply) {
  api = fakeApi(() => reply);
  return api.requests;
}

beforeEach(() => {
  delete process.env.DODO_PAYMENTS_API_KEY;
  deleteStore();
});

afterEach(async () => {
  api?.restore();
  api = undefined;
  delete process.env.DODO_PAYMENTS_API_KEY;
  await resetConfig();
  process.exitCode = 0;
});

describe('whoami with DODO_PAYMENTS_API_KEY', () => {
  test('shows the business, the key name, the scopes and the expiry from GET /me', async () => {
    process.env.DODO_PAYMENTS_API_KEY = 'dodo_live_abc.secret';
    const body = meBody(30);
    const requests = serve({ status: 200, body });
    const { ctx, blocks } = recordingContext();

    await handleWhoami(ctx);

    expect(
      requests.map((request) => [request.url.href, request.authorization]),
    ).toEqual([
      ['https://live.dodopayments.com/me', 'Bearer dodo_live_abc.secret'],
    ]);
    expect(details(blocks())).toEqual([
      {
        Mode: 'Live Mode',
        'Sign-in': 'API key (DODO_PAYMENTS_API_KEY)',
        Business: 'Acme (bus_1)',
        'Key name': 'CI',
        Scopes: 'payments:read, customers:read',
        Expires: body.credential.expires_at?.slice(0, 10),
      },
    ]);
  });

  test('warns about a key that expires in less than 14 days', async () => {
    process.env.DODO_PAYMENTS_API_KEY = 'dodo_test_abc.secret';
    const body = meBody(5);
    serve({ status: 200, body });
    const { ctx, blocks } = recordingContext();

    await handleWhoami(ctx);

    const date = body.credential.expires_at?.slice(0, 10) ?? 'no date';
    const warnings = infos(blocks()).filter((message) =>
      message.includes(date),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('in 5 days');
  });

  test('does not warn about a key that expires in 14 days or later', async () => {
    process.env.DODO_PAYMENTS_API_KEY = 'dodo_test_abc.secret';
    const body = meBody(14);
    serve({ status: 200, body });
    const { ctx, blocks } = recordingContext();

    await handleWhoami(ctx);

    const date = body.credential.expires_at?.slice(0, 10) ?? 'no date';
    expect(infos(blocks()).filter((message) => message.includes(date))).toEqual(
      [],
    );
  });

  test('shows the reason of the API for a refused key, and exits with 1', async () => {
    process.env.DODO_PAYMENTS_API_KEY = 'dodo_test_abc.secret';
    const message = 'This API key was revoked on 2026-12-01.';
    serve({ status: 401, body: { code: 'API_KEY_REVOKED', message } });
    const { ctx, blocks } = recordingContext();

    await handleWhoami(ctx);

    expect(
      errors(blocks()).filter((text) => text.includes(message)),
    ).toHaveLength(1);
    expect(process.exitCode).toBe(1);
  });
});

describe('whoami with a stored API key', () => {
  test('shows the business, the key name, the scopes and the expiry from GET /me', async () => {
    await saveConfig('test_mode', 'dodo_test_abc.secret');
    const body = meBody(30);
    const requests = serve({ status: 200, body });
    const { ctx, blocks } = recordingContext();

    await handleWhoami(ctx);

    expect(
      requests.map((request) => [request.url.href, request.authorization]),
    ).toEqual([
      ['https://test.dodopayments.com/me', 'Bearer dodo_test_abc.secret'],
    ]);
    expect(details(blocks())).toEqual([
      {
        Mode: 'Test Mode (active)',
        'Sign-in': 'API key',
        Business: 'Acme (bus_1)',
        'Key name': 'CI',
        Scopes: 'payments:read, customers:read',
        Expires: body.credential.expires_at?.slice(0, 10),
        Storage: `${configPath()} (encrypted)`,
      },
    ]);
  });
});
