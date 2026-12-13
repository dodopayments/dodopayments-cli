import DodoPayments from 'dodopayments';
import open from 'open';
import { modeOfKey, saveConfig, setSessionMode, type Mode } from '../../utils/auth';
import { expiryWarning, fetchMe, refusalMessage, type Me } from '../../utils/me';
import {
  loopbackSignIn,
  OAuthError,
  pollDeviceFlow,
  preferDeviceFlow,
  startDeviceFlow,
  type SignInResult,
} from '../../utils/oauth';
import type { CommandContext } from '../../tui/CommandContext';

const USAGE =
  'Usage: dodo login [--device]\n' +
  '       dodo login <api-key> [test|live]\n' +
  'A key that starts with dodo_test_ or dodo_live_ needs no mode.';

export interface LoginOptions {
  /** Use the device flow, also when a browser can open. */
  device?: boolean;
}

function normalizeMode(value: string): Mode | null {
  if (value === 'test' || value === 'test_mode') return 'test_mode';
  if (value === 'live' || value === 'live_mode') return 'live_mode';
  return null;
}

const modeLabel = (mode: Mode) => (mode === 'test_mode' ? 'Test Mode' : 'Live Mode');

/**
 * The mode of `dodo login <api-key> [test|live]`. A key tagged `dodo_test_` or `dodo_live_` has its mode.
 * An untagged legacy key needs the mode argument.
 */
export function apiKeyMode(apiKey: string, modeArg?: string): { mode: Mode } | { error: string } {
  const given = modeArg ? normalizeMode(modeArg) : null;
  if (modeArg && !given) return { error: `Invalid mode '${modeArg}'. Use 'test' or 'live'.` };
  const tagged = modeOfKey(apiKey);
  if (tagged && given && tagged !== given) {
    return { error: `This is a ${modeLabel(tagged)} key, but the mode is ${modeLabel(given)}.` };
  }
  const mode = tagged ?? given;
  if (!mode) return { error: 'The API key does not start with dodo_test_ or dodo_live_. Add the mode: test or live.' };
  return { mode };
}

async function apiKeyLogin(ctx: CommandContext, apiKey: string, mode: Mode): Promise<boolean> {
  const spinnerId = ctx.addBlock({ type: 'spinner', label: 'Verifying API key…' });
  let me: Me | null;
  try {
    me = await fetchMe(apiKey, mode);
    // An API without `GET /me` yet: a product list checks the key.
    if (!me) await new DodoPayments({ bearerToken: apiKey, environment: mode }).products.list({ page_size: 1 });
  } catch (error) {
    ctx.removeBlock(spinnerId);
    ctx.addBlock({
      type: 'error',
      message: `Authentication failed. ${refusalMessage(error)} Check your API key and mode.`,
    });
    process.exitCode = 1;
    return false;
  }
  ctx.removeBlock(spinnerId);
  const key = me?.credential.name ? `API key "${me.credential.name}"` : 'API key';
  const business = me ? ` for ${me.business_name || me.business_id}` : '';
  ctx.addBlock({ type: 'success', message: `${key} verified${business} in ${modeLabel(mode)}.` });
  const warning = me && expiryWarning(me, new Date());
  if (warning) ctx.addBlock({ type: 'info', message: warning });

  await saveConfig(mode, apiKey);
  ctx.addBlock({ type: 'success', message: 'Setup complete.' });
  return true;
}

async function deviceLogin(ctx: CommandContext): Promise<SignInResult> {
  const start = await startDeviceFlow();
  const url = start.verification_uri_complete ?? start.verification_uri;
  ctx.addBlock({
    type: 'info',
    message:
      `Open ${start.verification_uri} on any device and type the code ${start.user_code}.\n` +
      `Or open: ${url}\n` +
      'Type the code only if you started this sign-in yourself, just now.',
  });
  const spinnerId = ctx.addBlock({ type: 'spinner', label: 'Waiting for the approval…' });
  try {
    return await pollDeviceFlow(start);
  } finally {
    ctx.removeBlock(spinnerId);
  }
}

async function browserLogin(ctx: CommandContext): Promise<SignInResult> {
  const spinnerId = ctx.addBlock({ type: 'spinner', label: 'Waiting for the approval in your browser…' });
  try {
    return await loopbackSignIn(async (url) => {
      ctx.addBlock({ type: 'info', message: `If the browser does not open, go to:\n${url}` });
      await open(url);
    });
  } finally {
    ctx.removeBlock(spinnerId);
  }
}

async function oauthLogin(ctx: CommandContext, options: LoginOptions): Promise<boolean> {
  let result: SignInResult;
  try {
    if (options.device || preferDeviceFlow()) {
      result = await deviceLogin(ctx);
    } else {
      try {
        result = await browserLogin(ctx);
      } catch (error) {
        if (error instanceof OAuthError) throw error;
        // No browser could open. The device flow works from any device.
        result = await deviceLogin(ctx);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.addBlock({ type: 'error', message: `Sign-in failed. ${message}` });
    process.exitCode = 1;
    return false;
  }

  const { grant, replaced, revokeErrors } = result;
  const modes = grant.modes.map(modeLabel).join(', ');
  if (replaced.length > 0) {
    ctx.addBlock({ type: 'info', message: `This sign-in replaces the earlier ${modes} sign-in. The CLI revoked the earlier one.` });
    // A v3.7 grant can hold both modes. Its revoke also ends the mode that the new grant does not have.
    const lost = [...new Set(replaced.flatMap((old) => old.modes))].filter((mode) => !grant.modes.includes(mode));
    if (lost.length > 0) {
      const lostModes = lost.map(modeLabel).join(', ');
      ctx.addBlock({
        type: 'info',
        message: `The earlier sign-in also held ${lostModes}. It is signed out too. Run dodo login and choose ${lostModes} to sign in again.`,
      });
    }
  }
  for (const error of revokeErrors) {
    ctx.addBlock({
      type: 'error',
      message: `The server did not confirm the revoke of the earlier sign-in (${error}). Revoke it in Settings > Connected Apps.`,
    });
  }
  setSessionMode(grant.modes[0]!);
  ctx.addBlock({ type: 'success', message: `Signed in to ${modes} as ${grant.device_name}.` });
  return true;
}

export async function handleLogin(
  ctx: CommandContext,
  apiKeyArg?: string,
  modeArg?: string,
  options: LoginOptions = {},
): Promise<boolean> {
  if (ctx.invocation === 'cli') {
    if (apiKeyArg) {
      const resolved = apiKeyMode(apiKeyArg, modeArg);
      if ('error' in resolved) {
        ctx.addBlock({ type: 'error', message: resolved.error });
        ctx.addBlock({ type: 'info', message: USAGE });
        process.exitCode = 1;
        return false;
      }
      return apiKeyLogin(ctx, apiKeyArg, resolved.mode);
    }
    if (!options.device && !process.stdout.isTTY) {
      ctx.addBlock({
        type: 'error',
        message: 'No terminal for the sign-in. Set DODO_PAYMENTS_API_KEY, or run `dodo login --device`.',
      });
      ctx.addBlock({ type: 'info', message: USAGE });
      process.exitCode = 1;
      return false;
    }
    return oauthLogin(ctx, options);
  }

  const method = await ctx.promptSelect('Sign in with', [
    { label: 'Browser (recommended)', value: 'browser' },
    { label: 'Code on another device', value: 'device' },
    { label: 'API key', value: 'api_key' },
  ]);
  if (method !== 'api_key') return oauthLogin(ctx, { device: method === 'device' });

  await open('https://app.dodopayments.com/developer/api-keys');
  const apiKey = await ctx.promptInput('API key');
  // A key tagged dodo_test_ or dodo_live_ has its mode. Only an untagged legacy key needs the question.
  const mode =
    modeOfKey(apiKey) ??
    ((await ctx.promptSelect('Environment', [
      { label: 'Test Mode', value: 'test_mode' },
      { label: 'Live Mode', value: 'live_mode' },
    ])) as Mode);
  return apiKeyLogin(ctx, apiKey, mode);
}
