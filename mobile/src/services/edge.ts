// Calls a trusted MIRA Edge Function with the current user's session token
// (supabase.functions.invoke attaches it). The backend authenticates and
// authorizes the caller independently. Responses are validated; failures are
// mapped to safe messages. Nothing is logged.

import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

import { isRecord } from '@/lib/parse';
import { supabase } from '@/lib/supabase';
import type { ActionResult } from '@/types/actions';

const NETWORK_MESSAGE = 'You appear to be offline. Check your connection and try again.';
const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

export async function invokeEdgeFunction<T>(
  name: string,
  body: Record<string, unknown>,
  parse: (data: unknown) => T,
): Promise<ActionResult<T>> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });

    if (error) {
      if (error instanceof FunctionsHttpError) {
        try {
          const payload: unknown = await error.context.json();
          if (isRecord(payload) && typeof payload.error === 'string' && payload.error) {
            // Edge Functions return deliberately safe, user-facing messages.
            return {
              ok: false,
              message: payload.error,
              code: typeof payload.code === 'string' ? payload.code : null,
            };
          }
        } catch {
          // Fall through to the generic message.
        }
        return { ok: false, message: GENERIC_MESSAGE, code: null };
      }
      if (error instanceof FunctionsFetchError) return { ok: false, message: NETWORK_MESSAGE, code: null };
      return { ok: false, message: GENERIC_MESSAGE, code: null };
    }

    return { ok: true, data: parse(data) };
  } catch {
    return { ok: false, message: GENERIC_MESSAGE, code: null };
  }
}
