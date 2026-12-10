const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_MIN_REFRESH_INTERVAL_MS = 10 * 1000; // avoid refetching on forged unknown kids
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const jwksCache = new Map();

export class AuthError extends Error {
  constructor(message = "Unauthorized.", status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export function clearJwksCache() {
  jwksCache.clear();
}

export function normalizeTeamDomain(raw) {
  const value = String(raw || "").trim();
  if (!value || value.includes("REPLACE_WITH") || value.includes("<") || value.includes(">")) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    if (parsed.pathname && parsed.pathname !== "/") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isPlaceholder(value) {
  const trimmed = String(value || "").trim();
  return !trimmed || trimmed.includes("REPLACE_WITH") || trimmed.includes("<") || trimmed.includes(">");
}

function base64UrlToBytes(input) {
  if (typeof input !== "string" || !input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new AuthError("Malformed token encoding.", 401);
  }
  const padded = input + "=".repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment(segment) {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object");
    }
    return parsed;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError("Malformed token payload.", 401);
  }
}

function normalizeIssuer(iss) {
  return String(iss || "")
    .trim()
    .replace(/\/+$/, "");
}

function audienceMatches(audClaim, expectedAud) {
  if (typeof audClaim === "string") return audClaim === expectedAud;
  if (Array.isArray(audClaim)) return audClaim.some((item) => item === expectedAud);
  return false;
}

async function importRsaVerifyKey(jwk) {
  if (!jwk || jwk.kty !== "RSA") return null;
  if (jwk.use && jwk.use !== "sig") return null;
  if (jwk.alg && jwk.alg !== "RS256") return null;
  try {
    return await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  } catch {
    return null;
  }
}

async function fetchJwksEntry(certsUrl, fetchFn, nowMs) {
  const response = await fetchFn(certsUrl, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new AuthError("Unable to load Access verification keys.", 401);
  }
  const body = await response.json();
  const rawKeys = Array.isArray(body?.keys) ? body.keys : [];
  const keysByKid = new Map();
  const allKeys = [];
  for (const jwk of rawKeys) {
    const key = await importRsaVerifyKey(jwk);
    if (!key) continue;
    allKeys.push(key);
    if (typeof jwk.kid === "string" && jwk.kid) {
      const existing = keysByKid.get(jwk.kid) || [];
      existing.push(key);
      keysByKid.set(jwk.kid, existing);
    }
  }
  if (allKeys.length === 0) {
    throw new AuthError("No usable Access verification keys found.", 401);
  }
  const entry = { fetchedAt: nowMs, keysByKid, allKeys };
  jwksCache.set(certsUrl, entry);
  return entry;
}

async function getCandidateKeys(certsUrl, kid, fetchFn, nowMs, cacheTtlMs, minRefreshIntervalMs) {
  let entry = jwksCache.get(certsUrl);
  const expired = !entry || nowMs - entry.fetchedAt >= cacheTtlMs;
  if (expired) {
    entry = await fetchJwksEntry(certsUrl, fetchFn, nowMs);
  } else if (kid && !entry.keysByKid.has(kid) && nowMs - entry.fetchedAt >= minRefreshIntervalMs) {
    entry = await fetchJwksEntry(certsUrl, fetchFn, nowMs);
  }

  if (kid) {
    return entry.keysByKid.get(kid) || [];
  }
  return entry.allKeys;
}

export async function getAccessIdentity(request, env, options = {}) {
  const nowMs =
    typeof options.nowMs === "number"
      ? options.nowMs
      : typeof options.nowSeconds === "number"
        ? options.nowSeconds * 1000
        : Date.now();
  const nowSeconds = typeof options.nowSeconds === "number" ? options.nowSeconds : Math.floor(nowMs / 1000);
  const cacheTtlMs = typeof options.cacheTtlMs === "number" ? options.cacheTtlMs : DEFAULT_CACHE_TTL_MS;
  const minRefreshIntervalMs =
    typeof options.minRefreshIntervalMs === "number" ? options.minRefreshIntervalMs : DEFAULT_MIN_REFRESH_INTERVAL_MS;
  const fetchFn = options.fetchFn || globalThis.fetch;

  const url = new URL(request.url);
  if (String(env?.DEV_AUTH_BYPASS || "").toLowerCase() === "true" && LOCAL_DEV_HOSTS.has(url.hostname)) {
    const rawEmail = request.headers.get("X-Dev-User-Email") || env.DEV_AUTH_EMAIL || "dev@example.com";
    const email = String(rawEmail).trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      throw new AuthError("Invalid dev user email.", 401);
    }
    return { email, sub: null, authMethod: "dev-bypass" };
  }

  const token = String(request.headers.get("Cf-Access-Jwt-Assertion") || "").trim();
  if (!token) {
    throw new AuthError("Missing Cloudflare Access token.", 401);
  }

  const teamOrigin = normalizeTeamDomain(env?.TEAM_DOMAIN);
  const policyAud = String(env?.POLICY_AUD || "").trim();
  if (!teamOrigin || isPlaceholder(policyAud)) {
    throw new AuthError("Cloudflare Access verification is not configured.", 401);
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AuthError("Invalid Access token format.", 401);
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJsonSegment(headerB64);
  if (header.alg !== "RS256") {
    throw new AuthError("Unsupported token algorithm.", 401);
  }

  const payload = decodeJsonSegment(payloadB64);
  if (normalizeIssuer(payload.iss) !== teamOrigin) {
    throw new AuthError("Invalid token issuer.", 401);
  }
  if (!audienceMatches(payload.aud, policyAud)) {
    throw new AuthError("Invalid token audience.", 401);
  }
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
    throw new AuthError("Access token has expired.", 401);
  }
  if (
    payload.nbf !== undefined &&
    (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf)
  ) {
    throw new AuthError("Access token is not active yet.", 401);
  }

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) {
    throw new AuthError("Access token missing valid email claim.", 401);
  }

  const signatureBytes = base64UrlToBytes(signatureB64);
  const signingInputBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const certsUrl = `${teamOrigin}/cdn-cgi/access/certs`;
  const kid = typeof header.kid === "string" ? header.kid : "";
  const candidateKeys = await getCandidateKeys(certsUrl, kid, fetchFn, nowMs, cacheTtlMs, minRefreshIntervalMs);

  for (const key of candidateKeys) {
    const valid = await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, signatureBytes, signingInputBytes);
    if (valid) {
      return {
        email,
        sub: typeof payload.sub === "string" ? payload.sub : null,
        authMethod: "cloudflare-access",
      };
    }
  }

  throw new AuthError("Invalid Access token signature.", 401);
}
