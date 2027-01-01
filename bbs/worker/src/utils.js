const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];
const ID_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const TRIP_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789./";

const encoder = new TextEncoder();

export function getJstParts(ms = Date.now()) {
  const jst = new Date(ms + 9 * 60 * 60 * 1000);
  const year = jst.getUTCFullYear();
  const month = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const day = String(jst.getUTCDate()).padStart(2, "0");
  const weekday = WEEKDAYS_JA[jst.getUTCDay()];
  const hours = String(jst.getUTCHours()).padStart(2, "0");
  const minutes = String(jst.getUTCMinutes()).padStart(2, "0");
  const seconds = String(jst.getUTCSeconds()).padStart(2, "0");
  const centis = String(Math.floor(jst.getUTCMilliseconds() / 10)).padStart(
    2,
    "0"
  );

  return {
    isoDate: `${year}-${month}-${day}`,
    slashDate: `${year}/${month}/${day}`,
    dateStr: `${year}/${month}/${day}(${weekday}) ${hours}:${minutes}:${seconds}.${centis}`
  };
}

export async function sha256Bytes(input) {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return new Uint8Array(buf);
}

export async function sha256Hex(input) {
  const bytes = await sha256Bytes(input);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Bytes(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(sig);
}

export async function hmacSha256Base64Url(secret, message) {
  const bytes = await hmacSha256Bytes(secret, message);
  return bytesToBase64Url(bytes);
}

export function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToString(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] || 0) ^ (bBytes[i] || 0);
  }
  return diff === 0;
}

export function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim();
  return "127.0.0.1";
}

export function getSecret(env) {
  return env.ID_SECRET || "dev-local-id-secret-change-in-cloudflare";
}

export async function hashIp(ip, env) {
  const secret = getSecret(env);
  const hex = await sha256Hex(`ip:${secret}:${ip}`);
  return hex.slice(0, 32);
}

/**
 * 旧2ちゃんねる式の日替わりID（板別・JST 0時切替・9文字英数字）
 */
export async function generateDailyId(ip, boardSlug, isoDate, env) {
  const secret = getSecret(env);
  const bytes = await hmacSha256Bytes(
    secret,
    `daily-id:${isoDate}:${boardSlug}:${ip}`
  );
  let out = "";
  for (let i = 0; i < 9; i++) {
    out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  }
  return out;
}

/**
 * 旧2ちゃんねる式トリップ（#キー → ◆10文字）
 */
export async function generateTripcode(rawKey) {
  const bytes = await sha256Bytes(`tinywand-trip:${rawKey}`);
  let out = "◆";
  for (let i = 0; i < 10; i++) {
    out += TRIP_ALPHABET[bytes[i] % TRIP_ALPHABET.length];
  }
  return out;
}

/**
 * 名前欄の ◆ 偽装対策（手入力の ◆ を ◇ へ置換）
 */
export function sanitizeNameSymbols(str) {
  return String(str || "").replace(/◆/g, "◇").replace(/★/g, "☆");
}

export function normalizeLineEndings(str) {
  return String(str || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * 管理者セッショントークン生成（HMAC-SHA256署名、有効期限12時間）
 */
export async function createAdminToken(env) {
  const secret = env.ADMIN_PASSWORD;
  if (!secret) {
    throw new Error("ADMIN_PASSWORD secret is not configured");
  }
  const payload = {
    role: "admin",
    iat: Date.now(),
    exp: Date.now() + 12 * 60 * 60 * 1000
  };
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await hmacSha256Base64Url(`${secret}:${getSecret(env)}`, payloadB64);
  return `${payloadB64}.${sig}`;
}

export async function verifyAdminToken(request, env) {
  const secret = env.ADMIN_PASSWORD;
  if (!secret) return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return false;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expected = await hmacSha256Base64Url(
    `${secret}:${getSecret(env)}`,
    payloadB64
  );
  if (!timingSafeEqual(sig, expected)) return false;
  try {
    const payload = JSON.parse(base64UrlToString(payloadB64));
    return payload && payload.role === "admin" && Number(payload.exp) > Date.now();
  } catch {
    return false;
  }
}

export function resolveCorsOrigin(request, env) {
  const allowedRaw = (env.ALLOWED_ORIGINS || "*").trim();
  const origin = request.headers.get("Origin") || "";
  if (allowedRaw === "*") {
    return origin || "*";
  }
  const list = allowedRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (origin && list.includes(origin)) {
    return origin;
  }
  return list[0] || "*";
}

export function isOriginAllowed(request, env) {
  const allowedRaw = (env.ALLOWED_ORIGINS || "*").trim();
  if (allowedRaw === "*") return true;
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  const list = allowedRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.includes(origin);
}

export function corsHeaders(request, env) {
  const allowOrigin = resolveCorsOrigin(request, env);
  const headers = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Log-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
  return headers;
}

export function jsonResponse(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env)
    }
  });
}

export function errorResponse(message, status, request, env, code = "ERROR") {
  return jsonResponse({ ok: false, code, error: message }, status, request, env);
}

export async function readJsonBody(request, maxBytes = 65536) {
  const text = await request.text();
  if (text.length > maxBytes) {
    throw Object.assign(new Error("リクエストサイズが大きすぎます。"), {
      status: 413
    });
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("JSONの形式が正しくありません。"), {
      status: 400
    });
  }
}

export async function getSettingsMap(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  for (const row of results || []) {
    map[row.key] = row.value;
  }
  return map;
}
