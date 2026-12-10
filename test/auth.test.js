import test from "node:test";
import assert from "node:assert/strict";
import { clearJwksCache, getAccessIdentity, normalizeTeamDomain } from "../src/auth.js";

function toBase64Url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function generateRsaKeyPair(kid = "test-kid-1") {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicJwk.kid = kid;
  publicJwk.alg = "RS256";
  publicJwk.use = "sig";
  return { privateKey: pair.privateKey, publicJwk };
}

async function signJwt(payload, privateKey, headerOverrides = {}) {
  const header = { alg: "RS256", typ: "JWT", kid: "test-kid-1", ...headerOverrides };
  const headerB64 = toBase64Url(JSON.stringify(header));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    privateKey,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  return `${headerB64}.${payloadB64}.${toBase64Url(sig)}`;
}

function jwksFetch(keys) {
  const fetchFn = async () =>
    new Response(JSON.stringify({ keys: typeof keys === "function" ? keys() : keys }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  return { fetchFn };
}

const TEAM = "https://your-team.cloudflareaccess.com";
const AUD = "aud-tag-123456";
const NOW = 1_800_000_000;

test("normalizeTeamDomain handles bare hostnames and rejects placeholders", () => {
  assert.equal(normalizeTeamDomain("your-team.cloudflareaccess.com"), TEAM);
  assert.equal(normalizeTeamDomain(`${TEAM}/`), TEAM);
  assert.equal(normalizeTeamDomain("REPLACE_WITH_YOUR_TEAM.cloudflareaccess.com"), null);
  assert.equal(normalizeTeamDomain("<team>.cloudflareaccess.com"), null);
  assert.equal(normalizeTeamDomain("http://your-team.cloudflareaccess.com"), null);
  assert.equal(normalizeTeamDomain(""), null);
});

test("verifies a valid RS256 Cloudflare Access JWT and lowercases email", async () => {
  clearJwksCache();
  const { privateKey, publicJwk } = await generateRsaKeyPair("k1");
  const { fetchFn } = jwksFetch([publicJwk]);
  const token = await signJwt(
    { iss: TEAM, aud: [AUD], exp: NOW + 300, email: "  Sam.Tester@Example.COM ", sub: "user-sub-1" },
    privateKey,
    { kid: "k1" }
  );
  const identity = await getAccessIdentity(
    new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD },
    { fetchFn, nowSeconds: NOW }
  );
  assert.equal(identity.email, "sam.tester@example.com");
  assert.equal(identity.sub, "user-sub-1");
  assert.equal(identity.authMethod, "cloudflare-access");
});

test("rejects a missing JWT even if a plain Access email header is forged", async () => {
  clearJwksCache();
  const req = new Request("https://app-name.example/api/me", {
    headers: { "Cf-Access-Authenticated-User-Email": "intruder@example.com" },
  });
  await assert.rejects(
    () => getAccessIdentity(req, { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD }, { nowSeconds: NOW }),
    (err) => err.status === 401 && /Missing Cloudflare Access token/.test(err.message)
  );
});

test("fails closed when Access config is missing or a placeholder", async () => {
  clearJwksCache();
  const req = new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": "a.b.c" } });
  await assert.rejects(
    () => getAccessIdentity(req, { TEAM_DOMAIN: TEAM, POLICY_AUD: "REPLACE_WITH_ACCESS_AUD" }, { nowSeconds: NOW }),
    (err) => err.status === 401
  );
  await assert.rejects(
    () => getAccessIdentity(req, { TEAM_DOMAIN: "", POLICY_AUD: AUD }, { nowSeconds: NOW }),
    (err) => err.status === 401
  );
});

test("rejects expired, wrong-aud, wrong-iss, and wrong-key tokens", async () => {
  clearJwksCache();
  const { privateKey, publicJwk } = await generateRsaKeyPair("k1");
  const other = await generateRsaKeyPair("k1");
  const { fetchFn } = jwksFetch([publicJwk]);
  const env = { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };
  const base = { iss: TEAM, aud: [AUD], exp: NOW + 300, email: "a@example.com" };

  const expired = await signJwt({ ...base, exp: NOW - 1 }, privateKey, { kid: "k1" });
  await assert.rejects(
    () =>
      getAccessIdentity(
        new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": expired } }),
        env,
        { fetchFn, nowSeconds: NOW }
      ),
    (err) => err.status === 401
  );

  const wrongAud = await signJwt({ ...base, aud: "other-aud" }, privateKey, { kid: "k1" });
  await assert.rejects(
    () =>
      getAccessIdentity(
        new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": wrongAud } }),
        env,
        { fetchFn, nowSeconds: NOW }
      ),
    (err) => err.status === 401
  );

  const wrongIss = await signJwt({ ...base, iss: "https://evil.example" }, privateKey, { kid: "k1" });
  await assert.rejects(
    () =>
      getAccessIdentity(
        new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": wrongIss } }),
        env,
        { fetchFn, nowSeconds: NOW }
      ),
    (err) => err.status === 401
  );

  const wrongKey = await signJwt(base, other.privateKey, { kid: "k1" });
  await assert.rejects(
    () =>
      getAccessIdentity(
        new Request("https://app-name.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": wrongKey } }),
        env,
        { fetchFn, nowSeconds: NOW }
      ),
    (err) => err.status === 401
  );
});

test("DEV_AUTH_BYPASS works only on localhost", async () => {
  clearJwksCache();
  const env = { DEV_AUTH_BYPASS: "true", DEV_AUTH_EMAIL: "dev.user@example.com", TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };
  const local = await getAccessIdentity(new Request("http://localhost:8787/api/me"), env);
  assert.equal(local.email, "dev.user@example.com");
  assert.equal(local.authMethod, "dev-bypass");

  await assert.rejects(
    () => getAccessIdentity(new Request("https://app-name.example/api/me"), env),
    (err) => err.status === 401
  );
});
