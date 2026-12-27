import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as getAuth, onRequestPost as login, onRequestDelete as logout } from '../functions/api/admin/auth.js';
import {
  createSessionCookie,
  verifyAdminSession
} from '../functions/_lib/admin-session.js';
import {
  onRequestGet as getEvents,
  onRequestPost as updateEvent
} from '../functions/api/admin/events.js';

const env = {
  ADMIN_PASSWORD: 'a-strong-admin-password-with-32-chars',
  ADMIN_SESSION_SECRET: 'session-signing-secret-with-at-least-32-bytes',
  SUBMISSION_RATE_LIMIT_SECRET: 'rate-limit-secret-with-at-least-32-bytes'
};

function createDatabase() {
  const loginLimits = new Map();
  const statements = [];
  return {
    statements,
    prepare(sql) {
      const statement = { sql, values: [] };
      statements.push(statement);
      return {
        bind(...values) {
          statement.values = values;
          return this;
        },
        async first() {
          if (!statement.sql.includes('INSERT INTO admin_login_limits')) return null;
          const [key, now, resetBefore] = statement.values;
          let record = loginLimits.get(key);
          if (!record || record.window_start <= resetBefore) {
            record = { window_start: now, failed_attempts: 0 };
            loginLimits.set(key, record);
          }
          return { ...record };
        },
        async run() {
          if (statement.sql.startsWith('DELETE FROM admin_login_limits WHERE window_start')) {
            const [cutoff] = statement.values;
            for (const [key, value] of loginLimits) {
              if (value.window_start < cutoff) loginLimits.delete(key);
            }
          } else if (statement.sql.startsWith('UPDATE admin_login_limits')) {
            const [key] = statement.values;
            const record = loginLimits.get(key);
            if (record) record.failed_attempts += 1;
          } else if (statement.sql.startsWith('DELETE FROM admin_login_limits WHERE client_hash')) {
            loginLimits.delete(statement.values[0]);
          }
          return { meta: { changes: 1 } };
        },
        async all() {
          return { results: [{ id: 1, titel: 'Tanzabend', status: 'pending' }] };
        }
      };
    }
  };
}

function loginRequest(password, { origin = 'https://tanzkalender.example', body } = {}) {
  return new Request('https://tanzkalender.example/api/admin/auth', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {})
    },
    body: body ?? JSON.stringify({ password })
  });
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function signedCookie(payload, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(payload)
  ));
  return `__Host-tanz_admin_session=${payload}.${base64Url(signature)}`;
}

test('logs in with the shared password and protects admin actions with a signed cookie', async () => {
  const DB = createDatabase();
  const wrongResponse = await login({
    request: loginRequest('incorrect-password'),
    env: { ...env, DB }
  });
  assert.equal(wrongResponse.status, 401);

  const response = await login({
    request: loginRequest(env.ADMIN_PASSWORD),
    env: { ...env, DB }
  });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get('Set-Cookie');
  assert.match(setCookie, /^__Host-tanz_admin_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';', 1)[0];

  const sessionResponse = await getAuth({
    request: new Request('https://tanzkalender.example/api/admin/auth', {
      headers: { Cookie: cookie }
    }),
    env: { ...env, DB }
  });
  assert.deepEqual(await sessionResponse.json(), { authenticated: true });

  const eventResponse = await getEvents({
    request: new Request('https://tanzkalender.example/api/admin/events', {
      headers: { Cookie: cookie }
    }),
    env: { ...env, DB }
  });
  assert.equal(eventResponse.status, 200);

  const blockedMutation = await updateEvent({
    request: new Request('https://tanzkalender.example/api/admin/events', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
        Origin: 'https://other.example'
      },
      body: JSON.stringify({ id: 1, action: 'approve' })
    }),
    env: { ...env, DB }
  });
  assert.equal(blockedMutation.status, 403);

  const approved = await updateEvent({
    request: new Request('https://tanzkalender.example/api/admin/events', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
        Origin: 'https://tanzkalender.example'
      },
      body: JSON.stringify({ id: 1, action: 'approve' })
    }),
    env: { ...env, DB }
  });
  assert.equal(approved.status, 200);
  assert.match(DB.statements.find(({ sql }) => sql.includes("SET status = 'approved'")).sql, /WHERE id = \? AND status = 'pending'/);

  const loggedOut = await logout({
    request: new Request('https://tanzkalender.example/api/admin/auth', {
      method: 'DELETE',
      headers: { Origin: 'https://tanzkalender.example' }
    }),
    env: { ...env, DB }
  });
  assert.equal(loggedOut.status, 200);
  assert.match(loggedOut.headers.get('Set-Cookie'), /Max-Age=0/);
});

test('rejects missing, modified, and expired sessions', async () => {
  const request = new Request('https://tanzkalender.example/api/admin/events');
  assert.equal((await verifyAdminSession(request, env)).status, 401);

  const DB = createDatabase();
  const protectedResponse = await getEvents({
    request,
    env: { ...env, DB }
  });
  assert.equal(protectedResponse.status, 401);
  assert.equal(DB.statements.length, 0);

  const cookieHeader = await createSessionCookie(env);
  const cookie = cookieHeader.split(';', 1)[0];
  const modifiedValue = cookie.replace(/.$/, cookie.endsWith('A') ? 'B' : 'A');
  const modified = await verifyAdminSession(new Request(request.url, {
    headers: { Cookie: modifiedValue }
  }), env);
  assert.equal(modified.status, 401);

  const expiredPayload = `${Math.floor(Date.now() / 1000) - 1}.${base64Url(crypto.getRandomValues(new Uint8Array(24)))}`;
  const expiredCookie = await signedCookie(expiredPayload, env.ADMIN_SESSION_SECRET);
  const expired = await verifyAdminSession(new Request(request.url, {
    headers: { Cookie: expiredCookie }
  }), env);
  assert.equal(expired.status, 401);
});

test('limits login attempts and resets the counter after a successful login', async () => {
  const DB = createDatabase();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await login({
      request: loginRequest('incorrect-password'),
      env: { ...env, DB }
    });
    assert.equal(response.status, 401);
  }

  const blocked = await login({
    request: loginRequest('incorrect-password'),
    env: { ...env, DB }
  });
  assert.equal(blocked.status, 429);

  const otherIpRequest = new Request('https://tanzkalender.example/api/admin/auth', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://tanzkalender.example',
      'CF-Connecting-IP': '192.0.2.2'
    },
    body: JSON.stringify({ password: env.ADMIN_PASSWORD })
  });
  const allowed = await login({ request: otherIpRequest, env: { ...env, DB } });
  assert.equal(allowed.status, 200);
});

test('requires same-origin login and configured secrets', async () => {
  const DB = createDatabase();
  const crossOrigin = await login({
    request: loginRequest(env.ADMIN_PASSWORD, { origin: 'https://attacker.example' }),
    env: { ...env, DB }
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal(DB.statements.length, 0);

  const unconfigured = await getAuth({
    request: new Request('https://tanzkalender.example/api/admin/auth'),
    env: { DB }
  });
  assert.equal(unconfigured.status, 503);
});

test('rejects oversized login request bodies', async () => {
  const DB = createDatabase();
  const response = await login({
    request: loginRequest('', { body: JSON.stringify({ password: 'x'.repeat(3000) }) }),
    env: { ...env, DB }
  });
  assert.equal(response.status, 413);
  assert.equal(DB.statements.length, 0);
});
