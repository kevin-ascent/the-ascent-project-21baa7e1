import { supabase } from "@/lib/supabase";

/**
 * Calls a Supabase edge function and surfaces the *real* server error.
 *
 * supabase.functions.invoke() collapses every non-2xx into the opaque message
 * "Edge Function returned a non-2xx status code", which hides the actual cause
 * (missing auth header, missing API key secret, function not deployed, ...).
 * This reads the response body so the UI and console show what really failed.
 */
export async function invokeFunction<T = unknown>(
  name: string,
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });

  if (!error) return data as T;

  let detail = error.message;
  let status: number | undefined;

  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    status = context.status;
    try {
      const text = await context.clone().text();
      try {
        const parsed = JSON.parse(text) as { error?: string; message?: string };
        detail = parsed.error ?? parsed.message ?? text ?? detail;
      } catch {
        if (text) detail = text;
      }
    } catch {
      /* body already consumed — keep the generic message */
    }
  }

  const message = status ? `${name} failed (${status}): ${detail}` : `${name} failed: ${detail}`;
  console.error(`[edge] ${message}`, error);
  throw new Error(message);
}
