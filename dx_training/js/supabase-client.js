/**
 * DX能力向上システム用 Supabase クライアント
 * 既存の transfer/ と同じ Supabase プロジェクトに接続し、
 * テーブル・関数は dx_ プレフィックスで完全分離して利用します。
 */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://mhvuhhovskpbzerkioke.supabase.co";
const SUPABASE_KEY = "sb_publishable_BsoP78nhe_ktp-9sPFRbUw_ZpK5Auk9";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
