import {
  adminAuthConfig,
  authJson,
  authNotConfiguredResponse,
  clearSessionCookie,
  clientRateLimitKey,
  createSessionCookie,
  isSameOrigin,
  loginRateLimit,
  verifyAdminPassword,
  verifyAdminSession
} from '../../_lib/admin-session.js';

const MAX_REQUEST_BYTES = 2048;

class RequestTooLargeError extends Error {}

function unavailable() {
  return authJson({ error: 'Die Anmeldung ist gerade nicht verfügbar.' }, 503);
}

async function readJsonBody(request) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null &&
      (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_REQUEST_BYTES)) {
    throw new RequestTooLargeError();
  }

  const reader = request.body?.getReader();
  if (!reader) throw new Error('Empty request body.');

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new RequestTooLargeError();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function requireSameOrigin(request) {
  return isSameOrigin(request)
    ? null
    : authJson({ error: 'Ungültige Anfrage.' }, 403);
}

export async function onRequestGet({ request, env }) {
  if (!adminAuthConfig.configured(env)) return authNotConfiguredResponse();
  const session = await verifyAdminSession(request, env);
  return authJson({ authenticated: session.ok });
}

export async function onRequestPost({ request, env }) {
  if (!adminAuthConfig.configured(env)) return authNotConfiguredResponse();
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return authJson({ error: 'Bitte sende eine gültige Anfrage.' }, 415);
  }

  let input;
  try {
    input = await readJsonBody(request);
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      return authJson({ error: 'Die Anfrage ist zu groß.' }, 413);
    }
    return authJson({ error: 'Bitte sende eine gültige Anfrage.' }, 400);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof input.password !== 'string' || input.password.length > 256) {
    return authJson({ error: 'Bitte gib ein gültiges Passwort ein.' }, 400);
  }

  try {
    const key = await clientRateLimitKey(request, env);
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `DELETE FROM admin_login_limits WHERE window_start < ?`
    ).bind(now - 24 * 60 * 60).run();

    const attempts = await env.DB.prepare(
      `INSERT INTO admin_login_limits (client_hash, window_start, failed_attempts)
       VALUES (?, ?, 0)
       ON CONFLICT(client_hash) DO UPDATE SET
         failed_attempts = CASE WHEN window_start <= ? THEN 0 ELSE failed_attempts END,
         window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
       RETURNING failed_attempts, window_start`
    ).bind(key, now, now - loginRateLimit.windowSeconds, now - loginRateLimit.windowSeconds).first();

    if (!attempts) return unavailable();
    if (attempts.failed_attempts >= loginRateLimit.maxAttempts &&
        attempts.window_start > now - loginRateLimit.windowSeconds) {
      return authJson({ error: 'Zu viele fehlgeschlagene Anmeldungen. Bitte warte 15 Minuten.' }, 429);
    }

    if (!await verifyAdminPassword(input.password, env)) {
      await env.DB.prepare(
        `UPDATE admin_login_limits SET failed_attempts = failed_attempts + 1 WHERE client_hash = ?`
      ).bind(key).run();
      return authJson({ error: 'Das Passwort ist nicht korrekt.' }, 401);
    }

    await env.DB.prepare(`DELETE FROM admin_login_limits WHERE client_hash = ?`).bind(key).run();
    const cookie = await createSessionCookie(env);
    return authJson(
      { authenticated: true },
      200,
      { 'Set-Cookie': cookie }
    );
  } catch {
    return unavailable();
  }
}

export async function onRequestDelete({ request, env }) {
  if (!adminAuthConfig.configured(env)) return authNotConfiguredResponse();
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  return authJson(
    { authenticated: false },
    200,
    { 'Set-Cookie': clearSessionCookie() }
  );
}
