const SESSION_COOKIE = '__Host-tanz_admin_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_FAILED_LOGINS = 5;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const MIN_PASSWORD_LENGTH = 16;
const MIN_SECRET_BYTES = 32;

function isConfigured(env) {
  const { ADMIN_PASSWORD, ADMIN_SESSION_SECRET, SUBMISSION_RATE_LIMIT_SECRET } = env;
  return typeof ADMIN_PASSWORD === 'string' &&
    ADMIN_PASSWORD.length >= MIN_PASSWORD_LENGTH &&
    typeof ADMIN_SESSION_SECRET === 'string' &&
    new TextEncoder().encode(ADMIN_SESSION_SECRET).length >= MIN_SECRET_BYTES &&
    typeof SUBMISSION_RATE_LIMIT_SECRET === 'string' &&
    new TextEncoder().encode(SUBMISSION_RATE_LIMIT_SECRET).length >= MIN_SECRET_BYTES &&
    new Set([ADMIN_PASSWORD, ADMIN_SESSION_SECRET, SUBMISSION_RATE_LIMIT_SECRET]).size === 3;
}

function encodeBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url value.');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(value)
  ));
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

function getCookie(request) {
  const cookieHeader = request.headers.get('Cookie') || '';
  for (const part of cookieHeader.split(';')) {
    const [name, ...valueParts] = part.trim().split('=');
    if (name === SESSION_COOKIE) return valueParts.join('=');
  }
  return '';
}

function cookieHeader(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function authJson(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      ...headers
    }
  });
}

export function isSameOrigin(request) {
  return request.headers.get('Origin') === new URL(request.url).origin;
}

export function authNotConfiguredResponse() {
  return authJson({ error: 'Der Admin-Zugang ist nicht vollständig konfiguriert.' }, 503);
}

export async function createSessionCookie(env) {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const payload = `${expiresAt}.${nonce}`;
  const signature = encodeBase64Url(await hmac(env.ADMIN_SESSION_SECRET, payload));
  return cookieHeader(`${payload}.${signature}`, SESSION_TTL_SECONDS);
}

export function clearSessionCookie() {
  return cookieHeader('', 0);
}

export async function verifyAdminSession(request, env) {
  if (!isConfigured(env)) return { ok: false, status: 503, error: 'Der Admin-Zugang ist nicht vollständig konfiguriert.' };

  try {
    const parts = getCookie(request).split('.');
    if (parts.length !== 3 || parts.join('.').length > 256) throw new Error('Invalid session.');

    const [expiresAtText, nonce, signatureText] = parts;
    if (!/^\d{10}$/.test(expiresAtText) || !/^[A-Za-z0-9_-]{32}$/.test(nonce)) {
      throw new Error('Invalid session.');
    }
    const expiresAt = Number(expiresAtText);
    const now = Math.floor(Date.now() / 1000);
    if (expiresAt <= now || expiresAt > now + SESSION_TTL_SECONDS) throw new Error('Expired session.');

    const signature = decodeBase64Url(signatureText);
    const expected = await hmac(env.ADMIN_SESSION_SECRET, `${expiresAtText}.${nonce}`);
    if (!constantTimeEqual(signature, expected)) throw new Error('Invalid session signature.');
    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: 'Bitte melde dich erneut an.' };
  }
}

export async function verifyAdminPassword(candidate, env) {
  if (!isConfigured(env)) return false;
  const [expected, actual] = await Promise.all([
    hmac(env.ADMIN_SESSION_SECRET, env.ADMIN_PASSWORD),
    hmac(env.ADMIN_SESSION_SECRET, candidate)
  ]);
  return constantTimeEqual(expected, actual);
}

export async function clientRateLimitKey(request, env) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  return encodeBase64Url(await hmac(env.SUBMISSION_RATE_LIMIT_SECRET, `login:${address}`));
}

export const loginRateLimit = {
  maxAttempts: MAX_FAILED_LOGINS,
  windowSeconds: LOGIN_WINDOW_SECONDS
};

export const adminAuthConfig = {
  configured: isConfigured
};
