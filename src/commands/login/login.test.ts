import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeApi, recordingContext, type ApiReply } from '../../test-helpers';
import { apiKeyModes, resetConfig } from '../../utils/auth';
import { apiKeyMode, handleLogin } from './index';

test('dodo login with no terminal exits with 1', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dodo-login-test-'));
  try {
    const child = Bun.spawn([process.execPath, 'src/index.ts', 'login'], {
      cwd: join(import.meta.dir, '..', '..', '..'),
      env: { ...process.env, HOME: home, USERPROFILE: home },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [code, , stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(stderr).toContain('No terminal for the sign-in');
    expect(code).toBe(1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

describe('apiKeyMode', () => {
  test('a key tagged dodo_test_ or dodo_live_ needs no mode', () => {
    expect(apiKeyMode('dodo_test_abc.secret')).toEqual({ mode: 'test_mode' });
    expect(apiKeyMode('dodo_live_abc.secret')).toEqual({ mode: 'live_mode' });
  });

  test('a mode that matches the tag is accepted', () => {
    expect(apiKeyMode('dodo_live_abc.secret', 'live')).toEqual({ mode: 'live_mode' });
  });

  test('an untagged legacy key takes the mode argument', () => {
    expect(apiKeyMode('abc.secret', 'live')).toEqual({ mode: 'live_mode' });
    expect(apiKeyMode('abc.secret', 'test_mode')).toEqual({ mode: 'test_mode' });
  });

  test('an untagged legacy key without a mode is refused', () => {
    expect(apiKeyMode('abc.secret')).toHaveProperty('error');
  });

  test('a mode that contradicts the tag is refused', () => {
    expect(apiKeyMode('dodo_test_abc.secret', 'live')).toHaveProperty('error');
  });

  test('an unknown mode is refused', () => {
    expect(apiKeyMode('dodo_test_abc.secret', 'staging')).toHaveProperty('error');
  });
});

describe('dodo login <api-key>', () => {
  const me = {
    business_id: 'bus_1',
    business_name: 'Acme',
    live_mode: false,
    credential: {
      type: 'api_key',
      id: 'key_1',
      name: 'CI',
      scopes: ['payments:read'],
      allowed_cidrs: [],
      created_at: null,
      expires_at: null,
      never_expires: true,
    },
  };

  let api: ReturnType<typeof fakeApi> | undefined;
  function serve(reply: (url: URL) => ApiReply) {
    api = fakeApi(reply);
    return api.requests;
  }

  afterEach(async () => {
    api?.restore();
    api = undefined;
    await resetConfig();
    process.exitCode = 0;
  });

  test('stores a dodo_test_ key in test mode after GET /me accepts it', async () => {
    const requests = serve(() => ({ status: 200, body: me }));
    const { ctx } = recordingContext();

    expect(await handleLogin(ctx, 'dodo_test_abc.secret')).toBe(true);

    expect(requests.map((request) => request.url.href)).toEqual(['https://test.dodopayments.com/me']);
    expect(await apiKeyModes()).toEqual(['test_mode']);
  });

  test('stores an untagged legacy key in the mode of the argument', async () => {
    const requests = serve(() => ({ status: 200, body: { ...me, live_mode: true } }));
    const { ctx } = recordingContext();

    expect(await handleLogin(ctx, 'abc.secret', 'live')).toBe(true);

    expect(requests.map((request) => request.url.href)).toEqual(['https://live.dodopayments.com/me']);
    expect(await apiKeyModes()).toEqual(['live_mode']);
  });

  test('shows the reason of the API for a refused key, and stores nothing', async () => {
    const message = 'This API key expired on 2026-12-01.';
    serve(() => ({ status: 401, body: { code: 'API_KEY_EXPIRED', message } }));
    const { ctx, blocks } = recordingContext();

    expect(await handleLogin(ctx, 'dodo_test_abc.secret')).toBe(false);

    expect(blocks().filter((block) => block.type === 'error' && block.message.includes(message))).toHaveLength(1);
    expect(process.exitCode).toBe(1);
    expect(await apiKeyModes()).toEqual([]);
  });

  test('checks the key with a product list when the API has no GET /me yet', async () => {
    const requests = serve((url) =>
      url.pathname === '/me' ? { status: 404, body: { code: 'NOT_FOUND', message: 'Not found' } } : { status: 200, body: { items: [] } },
    );
    const { ctx } = recordingContext();

    expect(await handleLogin(ctx, 'dodo_test_abc.secret')).toBe(true);

    expect(requests.map((request) => request.url.pathname)).toEqual(['/me', '/products']);
    expect(await apiKeyModes()).toEqual(['test_mode']);
  });
});
