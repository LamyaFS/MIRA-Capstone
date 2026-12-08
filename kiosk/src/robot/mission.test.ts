import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_MISSION_URL,
  endMission,
  missionScreen,
  parseMissionStatus,
  readMissionConfig,
  startMission,
  type MissionStatus,
} from './mission.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

const status = (state: MissionStatus['state'], sessionId: string | null = 's1', error: string | null = null): MissionStatus => ({
  state,
  sessionId,
  error,
});

test('config: off unless enabled, loopback urls only', () => {
  assert.deepEqual(readMissionConfig({}), { enabled: false, url: DEFAULT_MISSION_URL });
  assert.deepEqual(readMissionConfig({ enabled: 'true', url: 'http://127.0.0.1:9000/' }), {
    enabled: true,
    url: 'http://127.0.0.1:9000',
  });
  assert.equal(readMissionConfig({ enabled: 'true', url: 'http://evil.example:8771' }).url, DEFAULT_MISSION_URL);
});

test('parse: unknown states and shapes are rejected', () => {
  assert.equal(parseMissionStatus(null), null);
  assert.equal(parseMissionStatus({ state: 'flying' }), null);
  assert.deepEqual(parseMissionStatus({ state: 'searching', sessionId: 's1', error: null, detail: 'x' }), status('searching'));
});

test('screen: the session shows only when the robot is ready for this session', () => {
  assert.equal(missionScreen(status('session'), 's1'), null);
  assert.notEqual(missionScreen(status('session', 'other'), 's1'), null);
  assert.equal(missionScreen(null, 's1')?.busy, true);
  assert.equal(missionScreen(status('searching'), 's1')?.title, 'MIRA is coming to you');
  assert.equal(missionScreen(status('undocking'), 's1')?.title, 'MIRA is coming to you');
  assert.equal(missionScreen(status('starting_ai'), 's1')?.title, 'MIRA has arrived');
  const failed = missionScreen(status('failed', 's1', 'UWB anchor not found'), 's1');
  assert.equal(failed?.offerHere, true);
  assert.equal(failed?.tone, 'error');
  assert.match(failed?.message ?? '', /UWB anchor not found/);
});

test('client: posts json with the agent header, accepts 409 bodies, null on failure', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const ok = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ state: 'searching', sessionId: 's1', error: null }), { status: 409 });
  }) as unknown as typeof fetch;
  assert.deepEqual(await startMission('http://127.0.0.1:8771', 's1', ok), status('searching'));
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8771/v1/mission/start');
  const headers = (calls[0]?.init.headers ?? {}) as Record<string, string>;
  assert.equal(headers['X-MIRA-Agent'], '1');
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { sessionId: 's1' });
  await endMission('http://127.0.0.1:8771', 's1', 'completed', ok);
  assert.deepEqual(JSON.parse(String(calls[1]?.init.body)), { sessionId: 's1', reason: 'completed' });
  const down = (async () => {
    throw new Error('refused');
  }) as unknown as typeof fetch;
  assert.equal(await startMission('http://127.0.0.1:8771', 's1', down), null);
  const broken = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
  assert.equal(await startMission('http://127.0.0.1:8771', 's1', broken), null);
});

test('app: the session runner is gated by the mission and every way out tells the robot', () => {
  const app = readFileSync(join(HERE, '..', 'App.tsx'), 'utf8');
  assert.match(app, /<MissionGate[^>]*sessionId=\{view\.session\.sessionId\}/);
  assert.match(app, /leave\(previous, 'ended'\)/);
  assert.match(app, /leave\(sessionId, 'completed'\)/);
  const runner = readFileSync(join(HERE, '..', 'components', 'SessionRunner.tsx'), 'utf8');
  assert.match(runner, /onSessionComplete\?\.\(session\.sessionId\)/);
});
