import { readGrants, storePath } from '../../utils/oauth';
import {
  apiKeyModes,
  configPath,
  envKeyMode,
  getSessionMode,
  readConfig,
  unreadableStoreMessages,
  type Config,
  type Mode,
} from '../../utils/auth';
import { expiryWarning, fetchMe, isRefusal, keyDetails, refusalMessage } from '../../utils/me';
import type { CommandContext } from '../../tui/CommandContext';
import type { BlockVariant } from '../../tui/types';

const ALL_MODES: Mode[] = ['test_mode', 'live_mode'];
const modeLabel = (mode: Mode) => (mode === 'live_mode' ? 'Live Mode' : 'Test Mode');

type KeyCheck = { rows: Record<string, string>; notice?: BlockVariant };

/**
 * The rows of an API key from `GET /me`: the business, the key name, the scopes and the expiry.
 * The notice warns about a key that expires soon, or gives the reason of the API for a refused key.
 */
async function checkApiKey(ctx: CommandContext, apiKey: string, mode: Mode): Promise<KeyCheck> {
  const spinnerId = ctx.addBlock({ type: 'spinner', label: 'Checking the API key…' });
  try {
    const me = await fetchMe(apiKey, mode);
    // An API without `GET /me` yet has no details.
    if (!me) return { rows: {} };
    const warning = expiryWarning(me, new Date());
    return { rows: keyDetails(me), notice: warning ? { type: 'info', message: warning } : undefined };
  } catch (error) {
    process.exitCode = 1;
    const message = isRefusal(error)
      ? `The API refused the ${modeLabel(mode)} API key. ${refusalMessage(error)}`
      : `Could not check the ${modeLabel(mode)} API key. ${refusalMessage(error)}`;
    return { rows: {}, notice: { type: 'error', message } };
  } finally {
    ctx.removeBlock(spinnerId);
  }
}

/**
 * Shows each signed-in mode: the sign-in method, the device name, the scopes, and the store file.
 * For an API key: the business, the key name, the scopes and the expiry, from `GET /me`.
 */
export async function handleWhoami(ctx: CommandContext): Promise<void> {
  // The same order as `resolveCredentials`: the environment variable, a pasted key, then OAuth.
  const envKey = process.env.DODO_PAYMENTS_API_KEY;
  if (envKey) {
    ctx.addBlock({ type: 'info', message: 'Signed in with the DODO_PAYMENTS_API_KEY environment variable. It overrides the stored sign-in.' });
    const mode = envKeyMode(envKey);
    const { rows, notice } = await checkApiKey(ctx, envKey, mode);
    ctx.addBlock({ type: 'detail', data: { Mode: modeLabel(mode), 'Sign-in': 'API key (DODO_PAYMENTS_API_KEY)', ...rows } });
    if (notice) ctx.addBlock(notice);
    return;
  }
  const grants = readGrants();
  const pasted = await apiKeyModes();
  const modes = ALL_MODES.filter((mode) => pasted.includes(mode) || grants.some((grant) => grant.modes.includes(mode)));
  const unreadable = await unreadableStoreMessages();
  for (const message of unreadable) ctx.addBlock({ type: 'error', message });
  if (unreadable.length > 0) process.exitCode = 1;
  if (modes.length === 0) {
    if (unreadable.length === 0) ctx.addBlock({ type: 'error', message: 'Not signed in. Run `dodo login`.' });
    process.exitCode = 1;
    return;
  }

  // `resolveCredentials` uses the saved mode when it is signed in, and else the first mode.
  const saved = getSessionMode();
  const active = saved && modes.includes(saved) ? saved : modes[0];
  const apiKeys: Config = pasted.length > 0 ? await readConfig() : {};

  for (const mode of modes) {
    const grant = grants.find((candidate) => candidate.modes.includes(mode));
    const data: Record<string, string> = { Mode: mode === active ? `${modeLabel(mode)} (active)` : modeLabel(mode) };
    let notice: BlockVariant | undefined;
    const apiKey = apiKeys[mode];
    if (apiKey) {
      data['Sign-in'] = 'API key';
      const check = await checkApiKey(ctx, apiKey, mode);
      Object.assign(data, check.rows);
      notice = check.notice;
      if (grant) data.Note = 'The API key has priority over the browser sign-in of this mode.';
      data.Storage = `${configPath()} (encrypted)`;
    } else if (grant) {
      data['Sign-in'] = 'Browser or device code (OAuth)';
      data.Device = grant.device_name;
      data.Scopes = grant.scope || 'Unknown';
      data['Signed in at'] = grant.signed_in_at;
      data.Storage = `${storePath()} (encrypted)`;
    }
    ctx.addBlock({ type: 'detail', data });
    if (notice) ctx.addBlock(notice);
  }
  if (modes.length > 1) {
    ctx.addBlock({ type: 'info', message: 'To change the active mode, run /switch in the TUI.' });
  }
}
