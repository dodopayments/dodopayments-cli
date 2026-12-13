import DodoPayments, { AuthenticationError, NotFoundError, PermissionDeniedError } from 'dodopayments';
import type { Mode } from './auth';
import { isDodoPaymentsAPIError } from './error';

/** The business and the credential of a request, from `GET /me`. */
export interface Me {
  business_id: string;
  business_name?: string | null;
  live_mode: boolean;
  credential: {
    type: 'api_key' | 'oauth' | 'workload';
    id?: string | null;
    name?: string | null;
    scopes?: string[] | null;
    allowed_cidrs?: string[] | null;
    created_at?: string | null;
    expires_at?: string | null;
    never_expires?: boolean | null;
  };
}

/** `login` and `whoami` warn about an API key that expires in fewer days than this. */
export const EXPIRY_WARNING_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `GET /me` with `apiKey`. `null` when the API has no `GET /me` yet. */
export async function fetchMe(apiKey: string, mode: Mode): Promise<Me | null> {
  // The SDK has no method for `GET /me` yet.
  const client = new DodoPayments({ bearerToken: apiKey, environment: mode });
  try {
    return await client.get<Me>('/me');
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** Why the API refused a key: its message, e.g. for API_KEY_EXPIRED, API_KEY_REVOKED or API_KEY_ROLLED. */
export function refusalMessage(error: unknown): string {
  if (isDodoPaymentsAPIError(error) && error.error.message)
    return error.error.message;
  if (error instanceof AuthenticationError) return 'The API key is not valid.';
  return error instanceof Error ? error.message : String(error);
}

/** True when the API answered 401 or 403 for the key. A network error or a 5xx is not a refusal. */
export function isRefusal(error: unknown): boolean {
  return error instanceof AuthenticationError || error instanceof PermissionDeniedError;
}

/** The expiry of the key, or `null` for a key that never expires. */
function expiry(me: Me): Date | null {
  const { expires_at, never_expires } = me.credential;
  return never_expires || !expires_at ? null : new Date(expires_at);
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** The `whoami` rows of an API key: the business, the key name, the scopes and the expiry. */
export function keyDetails(me: Me): Record<string, string> {
  const { name, scopes } = me.credential;
  const expiresAt = expiry(me);
  return {
    Business: me.business_name
      ? `${me.business_name} (${me.business_id})`
      : me.business_id,
    'Key name': name || 'No name',
    Scopes: scopes && scopes.length > 0 ? scopes.join(', ') : 'None',
    Expires: expiresAt ? day(expiresAt) : 'Never',
  };
}

/** A warning for an API key that expires less than `EXPIRY_WARNING_DAYS` days after `now`. */
export function expiryWarning(me: Me, now: Date): string | null {
  const expiresAt = expiry(me);
  if (!expiresAt) return null;
  const days = Math.floor((expiresAt.getTime() - now.getTime()) / DAY_MS);
  if (days >= EXPIRY_WARNING_DAYS) return null;
  const when =
    days < 1 ? 'in less than a day' : `in ${days} day${days === 1 ? '' : 's'}`;
  return `Warning: this API key expires ${when}, on ${day(expiresAt)}. Create a new key in the dashboard and switch to it before then.`;
}
