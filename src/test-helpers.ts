/**
 * Test doubles for the command tests: a context that records the blocks on screen, and a fake of the
 * Dodo Payments API that answers the requests of the SDK.
 */
import { spyOn } from 'bun:test';
import type { CommandContext } from './tui/CommandContext';
import type { BlockVariant } from './tui/types';

/** A CLI context that keeps the blocks on screen. A removed block, e.g. a spinner, is gone. */
export function recordingContext(): {
  ctx: CommandContext;
  blocks: () => BlockVariant[];
} {
  const shown = new Map<string, BlockVariant>();
  let next = 0;
  const ctx: CommandContext = {
    addBlock: (block) => {
      const id = `block_${next++}`;
      shown.set(id, block);
      return id;
    },
    updateBlock: () => {},
    removeBlock: (id) => {
      shown.delete(id);
    },
    promptInput: async () => '',
    promptSelect: async () => '',
    promptConfirm: async () => false,
    clear: () => shown.clear(),
    invocation: 'cli',
  };
  return { ctx, blocks: () => [...shown.values()] };
}

export type ApiReply = { status: number; body: unknown };
export type ApiRequest = { url: URL; authorization: string | null };

/** Answers each request of the SDK with `reply`, in place of the API. `restore` puts the real fetch back. */
export function fakeApi(reply: (url: URL) => ApiReply): {
  requests: ApiRequest[];
  restore: () => void;
} {
  const requests: ApiRequest[] = [];
  const fake = Object.assign(
    async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requests.push({
        url,
        authorization: new Headers(init?.headers).get('authorization'),
      });
      const { status, body } = reply(url);
      return Response.json(body, { status });
    },
    { preconnect: () => {} },
  );
  const spy = spyOn(globalThis, 'fetch').mockImplementation(fake);
  return { requests, restore: () => spy.mockRestore() };
}
