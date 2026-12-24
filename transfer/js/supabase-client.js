import { createClient } from
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL =
  "https://mhvuhhovskpbzerkioke.supabase.co/rest/v1/";

const SUPABASE_KEY =
  "sb_publishable_BsoP78nhe_ktp-9sPFRbUw_ZpK5Auk9";

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);
