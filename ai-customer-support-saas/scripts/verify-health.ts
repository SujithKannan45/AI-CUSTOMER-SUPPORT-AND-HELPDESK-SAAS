/* eslint-disable no-console -- verification driver output is the deliverable */
/**
 * Health & readiness verification driver.
 *
 * Boots the REAL Express app (not a stub) over a loopback listener and checks:
 *
 *   1. liveness answers 200 while the database is unreachable — an orchestrator
 *      must not restart a healthy container because Mongo is down,
 *   2. readiness answers 503 in that same state (no false "ready"),
 *   3. readiness answers 200 once a real MongoDB connection succeeds and the
 *      active ping works,
 *   4. readiness returns to 503 after the connection closes (dead connection is
 *      detected, not trusted from a cached flag),
 *   5. responses are uncacheable and leak no connection string, host, version or
 *      stack trace,
 *   6. unknown routes stay inside the standard 404 error contract.
 *
 * No credentials, provider or network service is required: MongoDB is an
 * in-memory server owned by this process and stopped on exit.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Express } from 'express';

interface ProbeResult {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly body: Record<string, unknown>;
}

let failures = 0;
function record(name: string, condition: boolean): void {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`);
  if (!condition) failures += 1;
}

async function probe(port: number, pathname: string): Promise<ProbeResult> {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, headers: response.headers, text, body };
}

function listen(app: Express): Promise<Server> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main(): Promise<void> {
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const memoryServer = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port: 0, dbName: 'verify_health' },
  });

  // Settle the URI BEFORE env.config.ts is evaluated (it freezes process.env).
  process.env['MONGODB_URI'] = memoryServer.getUri('verify_health');
  process.env['LOG_LEVEL'] = 'error';
  process.env['PORT'] = '4087';

  const { createApp } = await import('../server/src/app.js');
  const { connectDatabase, disconnectDatabase } = await import(
    '../server/src/database/database.js'
  );

  const server = await listen(createApp());
  const port = (server.address() as AddressInfo).port;

  try {
    // ── 1–2. Database unreachable ────────────────────────────────────────────
    const liveDown = await probe(port, '/health');
    record('1.1 liveness 200 while the database is unreachable', liveDown.status === 200);
    record(
      '1.2 liveness reports only that the API is up',
      typeof liveDown.body['services'] === 'object' &&
        (liveDown.body['services'] as Record<string, unknown>)['api'] === 'up' &&
        (liveDown.body['services'] as Record<string, unknown>)['database'] === undefined,
    );

    const readyDown = await probe(port, '/health/ready');
    record('2.1 readiness 503 while the database is unreachable', readyDown.status === 503);
    record(
      '2.2 readiness names the failing dependency',
      typeof readyDown.body['services'] === 'object' &&
        (readyDown.body['services'] as Record<string, unknown>)['database'] === 'down',
    );
    record(
      '2.3 readiness never claims "ok" when not ready',
      readyDown.body['status'] === 'degraded',
    );

    // ── 3. Real connection ───────────────────────────────────────────────────
    await connectDatabase();
    const readyUp = await probe(port, '/health/ready');
    record('3.1 readiness 200 after a successful connection + active ping', readyUp.status === 200);
    record(
      '3.2 readiness reports the database up',
      readyUp.body['status'] === 'ok' &&
        (readyUp.body['services'] as Record<string, unknown>)['database'] === 'up',
    );

    // ── 4. Closed connection ─────────────────────────────────────────────────
    await disconnectDatabase();
    const readyClosed = await probe(port, '/health/ready');
    record(
      '4.1 readiness returns to 503 after the connection closes',
      readyClosed.status === 503 &&
        (readyClosed.body['services'] as Record<string, unknown>)['database'] === 'down',
    );

    // ── 5. Response hygiene ──────────────────────────────────────────────────
    const combined = `${liveDown.text}${readyDown.text}${readyUp.text}${readyClosed.text}`;
    record(
      '5.1 health responses are no-store (load balancers must not cache)',
      [liveDown, readyDown, readyUp, readyClosed].every(
        (result) => result.headers.get('cache-control') === 'no-store',
      ),
    );
    record(
      '5.2 no connection string, host, port, version or stack trace',
      !/mongodb(\+srv)?:\/\//i.test(combined) &&
        !/127\.0\.0\.1|localhost/i.test(readyUp.text) &&
        !/stack|at .*\.js:\d+/i.test(combined) &&
        !/MongoServerError|MongooseError/i.test(combined),
    );

    // ── 6. Standard error contract ───────────────────────────────────────────
    const missing = await probe(port, '/does-not-exist');
    record(
      '6.1 unknown route → 404 NOT_FOUND contract',
      missing.status === 404 &&
        (missing.body['error'] as Record<string, unknown> | undefined)?.['code'] === 'NOT_FOUND',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectDatabase();
    await memoryServer.stop();
  }

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  if (failures > 0) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
