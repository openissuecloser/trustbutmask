// Config "include": shared files whose dictionary, domains and allow are added to the user's own.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConfig, readTeamFiles, withTeam } from '../src/config.ts';
import { Detector } from '../src/detect.ts';
import { createProxy } from '../src/proxy.ts';
import { configFile, DEFAULT_UPSTREAM } from '../src/settings.ts';
import { tempDir } from './tmp.ts';

const OPEN = String.fromCodePoint(0x27e6);
const TOKEN = 'c'.repeat(64);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };
const URL0 = 'http://127.0.0.1:8787';

function setup(own: object, shared: object | null) {
  const dir = tempDir('trustbutmask-team-');
  const teamPath = join(dir, 'team.json');
  const path = join(dir, 'config.json');
  if (shared) writeFileSync(teamPath, JSON.stringify(shared));
  writeFileSync(path, JSON.stringify({ ...own, include: [teamPath] }));
  const cfg = configFile(path).read().config;
  const sent: string[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] });
  }) as unknown as typeof fetch;
  const p = createProxy({
    upstream: DEFAULT_UPSTREAM, dictionary: cfg.dictionary, allow: cfg.allow, domains: cfg.domains,
    team: readTeamFiles(cfg.include), fetch: fakeFetch, log: () => {}, dashboardToken: TOKEN, configFile: configFile(path), port: 8787,
  });
  const view = async () => (await p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { headers: page }))).json();
  const save = (version: string, settings: unknown) =>
    p.handle(new Request(`${URL0}/_trustbutmask/api/config`, { method: 'POST', headers: { ...page, 'content-type': 'application/json' }, body: JSON.stringify({ version, settings }) }));
  const say = async (text: string) => {
    await p.handle(new Request(`${URL0}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', max_tokens: 1, messages: [{ role: 'user', content: text }] }) }));
    return sent.at(-1)!;
  };
  return { p, path, teamPath, view, save, say, writeTeam: (o: object) => writeFileSync(teamPath, JSON.stringify(o)) };
}

test('include: paths must be absolute or ~/, like learn', () => {
  assert.doesNotThrow(() => checkConfig({ include: ['/srv/team.json', '~/team.json'] }, 'c'));
  assert.throws(() => checkConfig({ include: ['team.json'] }, 'c'), /"include"의 항목은 .* 경로여야/);
  assert.throws(() => checkConfig({ include: 'team.json' }, 'c'), /"include"에는 배열을 써야/);
});

test('shared files: missing, malformed or holding other keys stop the start', () => {
  const dir = tempDir('trustbutmask-team-');
  assert.throws(() => readTeamFiles([join(dir, 'none.json')]), /include .*none\.json/);
  writeFileSync(join(dir, 'bad.json'), '{');
  assert.throws(() => readTeamFiles([join(dir, 'bad.json')]), /include .*bad\.json/);
  // A shared file must not redirect requests or turn on unchecked images.
  for (const key of ['upstream', 'allowBinary', 'binaryCleanFail', 'port', 'include', 'learn']) {
    writeFileSync(join(dir, 'k.json'), JSON.stringify({ [key]: key === 'allowBinary' ? true : key === 'binaryCleanFail' ? 'send' : 'x' }));
    assert.throws(() => readTeamFiles([join(dir, 'k.json')]), /dictionary·domains·allow만/, key);
  }
  writeFileSync(join(dir, 're.json'), JSON.stringify({ dictionary: [{ pattern: '(', regex: true }] }));
  // A bad regex fails where the server builds its detector, at startup or on save.
  assert.throws(() => new Detector(withTeam({}, readTeamFiles([join(dir, 're.json')]))));
  writeFileSync(join(dir, 'home.json'), JSON.stringify({ domains: ['example.org'] }));
  assert.deepEqual(readTeamFiles(['~/home.json'], dir)[0].domains, ['example.org'], '~/ is the home directory');
});

test('withTeam: own entries first, each entry once', () => {
  const team = [{ path: 't', dictionary: ['Falcon', 'Acme'], domains: ['corp.example'], allow: [] }];
  assert.deepEqual(withTeam({ dictionary: ['Acme'], allow: ['ok-1'] }, team), { dictionary: ['Acme', 'Falcon'], domains: ['corp.example'], allow: ['ok-1'] });
  const own = { dictionary: ['x'] };
  assert.equal(withTeam(own, []), own);
});

test('shared terms are masked; the page shows them read-only and saves only the own file', async () => {
  const t = setup({ dictionary: ['Acme'] }, { dictionary: ['Falcon'], domains: ['corp.example'] });
  const body = await t.say('Acme Falcon at db.corp.example');
  assert.ok(!/Acme|Falcon|corp\.example/.test(body), body);
  assert.ok(body.includes(`${OPEN}DICT_`) && body.includes(`${OPEN}DOMAIN_`));

  const v = await t.view();
  assert.deepEqual(v.settings.dictionary, ['Acme'], 'the editable list is the own file only');
  assert.equal(v.team[0].dictionary[0], 'Falcon');
  assert.equal(v.applied, true);
  const res = await t.save(v.version, { ...v.settings, dictionary: ['Acme', 'Blue'] });
  assert.equal(res.status, 200);
  const file = JSON.parse(readFileSync(t.path, 'utf8'));
  assert.deepEqual(file.dictionary, ['Acme', 'Blue']);
  assert.deepEqual(file.include, [t.teamPath], 'include is kept');
  assert.ok(!(await t.say('Falcon')).includes('Falcon'), 'shared terms still masked after the save');
});

test('an edited shared file shows as not applied, and a save applies it', async () => {
  const t = setup({}, { dictionary: ['Falcon'] });
  t.writeTeam({ dictionary: ['Falcon', 'Heron'] });
  const v = await t.view();
  assert.equal(v.applied, false);
  assert.equal(v.teamApplied, false);
  assert.ok((await t.say('Heron')).includes('Heron'), 'not applied yet');
  assert.equal((await t.save(v.version, v.settings)).status, 200);
  assert.ok(!(await t.say('Heron again')).includes('Heron'));
});

test('a term removed from the shared file is forgotten on save, unless the own list still has it', async () => {
  const t = setup({ dictionary: ['Acme'] }, { dictionary: ['Falcon', 'Acme'] });
  await t.say('Falcon and Acme');
  t.writeTeam({ dictionary: [] });
  const v = await t.view();
  assert.equal((await t.save(v.version, v.settings)).status, 200);
  const body = await t.say('Falcon and Acme');
  assert.ok(body.includes('Falcon'), 'no longer masked');
  assert.ok(!body.includes('Acme'), 'still in the own list');
});

test('a missing shared file blocks saving and is shown; masking goes on with what was read', async () => {
  const t = setup({}, { dictionary: ['Falcon'] });
  rmSync(t.teamPath);
  const v = await t.view();
  assert.match(v.teamError, /team\.json/);
  assert.equal(v.team[0].dictionary[0], 'Falcon', 'the last read entries are shown');
  const res = await t.save(v.version, { ...v.settings, dictionary: ['Blue'] });
  assert.ok(res.status >= 400);
  assert.equal(JSON.parse(readFileSync(t.path, 'utf8')).dictionary, undefined, 'nothing written');
  assert.ok(!(await t.say('Falcon')).includes('Falcon'));
});
