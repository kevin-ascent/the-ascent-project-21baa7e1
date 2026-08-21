import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Single Supabase client for the whole app: the external project.
// Credentials are pinned here (publishable/anon key is safe in client code)
// so the hosting environment cannot swap the backend out from under us.
const SUPABASE_URL = "https://lwqtimaduzxpwxfrojqb.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cXRpbWFkdXp4cHd4ZnJvanFiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI0MDg4ODMsImV4cCI6MjA5Nzk4NDg4M30.S4l5TIvc2fbzNjefKmZx1hxwIqY4POjZVpKhaGLfcEI";

function create() {
  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

let _client: ReturnType<typeof create> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof create>, {
  get(_target, prop, receiver) {
    if (!_client) _client = create();
    return Reflect.get(_client, prop, receiver);
  },
});

export const SUPABASE_FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
