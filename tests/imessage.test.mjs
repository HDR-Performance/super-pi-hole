import test from 'node:test';
import assert from 'node:assert/strict';
import { socialServices, familyDefaults, validateFamily, compileFamily, suffixPattern } from '../lib/family-dns.mjs';
import { createPiholeClient } from '../server/pihole-service.mjs';
import { fixtureFetch } from './fixtures/pihole-fixture.mjs';

const service = () => socialServices.find((s) => s.id === 'imessage');
const family = () => ({ ...familyDefaults(), profiles: [{ groupId: 1, name: 'Test family', timezone: 'UTC', blocked: ['imessage'], schedules: [] }] });
const engine = () => { const api = fixtureFetch(); return createPiholeClient({ url: 'http://pihole.example', writeEnabled: true, fetchImpl: api.request }); };

test('iMessage covers observed messaging hosts without broad Apple/security-service bans', () => {
  assert.ok(service());
  assert.match(service().warning, /not iMessage-only/);
  assert.match(service().warning, /FaceTime/);
  assert.match(service().warning, /cellular/);
  const pattern = new RegExp(suffixPattern(service().domains));
  for (const host of ['push.apple.com', 'init.push.apple.com', '29-courier2.push.apple.com', 'query.ess.apple.com', 'init.ess.apple.com']) assert.ok(pattern.test(host), host);
  for (const host of ['apple.com', 'icloud.com', 'idmsa.apple.com', 'updates.cdn-apple.com', 'captive.apple.com', 'kt-prod.ess.apple.com', 'notpush.apple.com', 'push.apple.com.evil.example']) assert.equal(pattern.test(host), false, host);
  assert.deepEqual(compileFamily(familyDefaults(), Date.now()), []);
  assert.ok(socialServices.find(s => s.id === 'roblox'), 'retain newer service coverage');
});

test('iMessage family schedules are validated, group-scoped and end-exclusive', () => {
  const c = family();
  assert.doesNotThrow(() => validateFamily(c));
  assert.deepEqual(compileFamily(c, Date.now())[0].groups, [1]);
  c.profiles[0].blocked = [];
  c.profiles[0].schedules = [{ id: 'night', enabled: true, mode: 'block-during', days: [1], start: '21:00', end: '07:00', services: ['imessage'], domains: [] }];
  assert.doesNotThrow(() => validateFamily(c));
  assert.equal(compileFamily(c, Date.parse('2026-09-07T22:00:00Z')).length, 1);
  assert.deepEqual(compileFamily(c, Date.parse('2026-09-08T07:00:00Z')), []);
});

test('iMessage network enable/disable verifies rules and retains unrelated rules', async () => {
  const client = engine();
  const domain = suffixPattern(service().domains);
  await client.act({ action: 'domain-add', domain, type: 'deny', kind: 'regex', groups: [0, 1], comment: 'Super Pi Hole network v1: social:imessage', confirmed: true });
  const saved = (await client.read('domains')).domains.find(r => r.domain === domain);
  assert.ok(saved.enabled);
  assert.deepEqual(saved.groups, [0, 1]);
  await client.act({ action: 'domain-delete', domain, type: 'deny', kind: 'regex', confirmed: true });
  assert.deepEqual((await client.read('domains')).domains.map(r => r.domain), ['telemetry.example']);
});

test('iMessage family reconciliation can add, verify and remove only its scoped rule', async () => {
  const client = engine();
  const desired = compileFamily(family(), Date.now());
  const applied = await client.syncFamily({ desired, expected: [], groupIds: [1] });
  assert.deepEqual((await client.read('domains')).domains.find(r => r.domain === desired[0].domain).groups, [1]);
  await client.syncFamily({ desired: [], expected: applied.rules, groupIds: [] });
  assert.deepEqual((await client.read('domains')).domains.map(r => r.domain), ['telemetry.example']);
});
