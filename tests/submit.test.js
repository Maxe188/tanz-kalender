import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/submit.js';

function futureDate() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function validInput(overrides = {}) {
  return {
    titel: 'Tanzabend',
    art: 'tanzabend',
    datum: futureDate(),
    ort_name: 'Gemeindesaal',
    stadt: 'Hamburg',
    bundesland: 'Hamburg',
    ...overrides
  };
}

function mockDatabase({ limitResult = { submissions: 1 } } = {}) {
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
        async run() {
          return { meta: { changes: 1 } };
        },
        async first() {
          return limitResult;
        }
      };
    }
  };
}

function makeRequest(body) {
  return new Request('https://tanzkalender.example/api/submit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '192.0.2.1'
    },
    body: JSON.stringify(body)
  });
}

const envWith = (DB) => ({ DB, SUBMISSION_RATE_LIMIT_SECRET: 'test-secret-with-at-least-32-characters' });

test('rejects unknown Bundesländer before touching the database', async () => {
  const DB = mockDatabase();
  const response = await onRequestPost({
    request: makeRequest(validInput({ bundesland: 'Unbekannt' })),
    env: envWith(DB)
  });

  assert.equal(response.status, 400);
  assert.equal(DB.statements.length, 0);
});

test('rejects control characters in submitted text', async () => {
  const DB = mockDatabase();
  const response = await onRequestPost({
    request: makeRequest(validInput({ titel: 'Tanzabend\n<script>' })),
    env: envWith(DB)
  });

  assert.equal(response.status, 400);
  assert.equal(DB.statements.length, 0);
});

test('preserves newlines in the event description', async () => {
  const DB = mockDatabase();
  const description = 'Erster Absatz\nZweiter Absatz';
  const response = await onRequestPost({
    request: makeRequest(validInput({ beschreibung: description })),
    env: envWith(DB)
  });

  assert.equal(response.status, 201);
  const insert = DB.statements.find(({ sql }) => sql.includes('INSERT INTO events'));
  assert.equal(insert.values.at(-1), description);
});

test('rejects request bodies larger than 16 KiB', async () => {
  const DB = mockDatabase();
  const response = await onRequestPost({
    request: makeRequest(validInput({ beschreibung: 'x'.repeat(20_000) })),
    env: envWith(DB)
  });

  assert.equal(response.status, 413);
  assert.equal(DB.statements.length, 0);
});

test('binds SQL-looking event text as data and stores the report as pending', async () => {
  const DB = mockDatabase();
  const title = "Ball'); DROP TABLE events; --";
  const response = await onRequestPost({
    request: makeRequest(validInput({ titel: title })),
    env: envWith(DB)
  });

  assert.equal(response.status, 201);
  const insert = DB.statements.find(({ sql }) => sql.includes('INSERT INTO events'));
  assert.ok(insert);
  assert.match(insert.sql, /VALUES \(\?, \?, \?,/);
  assert.doesNotMatch(insert.sql, /DROP TABLE/);
  assert.equal(insert.values[0], title);
  assert.match(insert.sql, /'pending'/);
});

test('limits each client to three valid submissions per hour', async () => {
  const DB = mockDatabase({ limitResult: null });
  const response = await onRequestPost({
    request: makeRequest(validInput()),
    env: envWith(DB)
  });

  assert.equal(response.status, 429);
  assert.equal(DB.statements.some(({ sql }) => sql.includes('INSERT INTO events')), false);
});

test('fails closed when the rate-limit secret is not configured', async () => {
  const DB = mockDatabase();
  const response = await onRequestPost({
    request: makeRequest(validInput()),
    env: { DB }
  });

  assert.equal(response.status, 503);
  assert.equal(DB.statements.some(({ sql }) => sql.includes('INSERT INTO events')), false);
});
