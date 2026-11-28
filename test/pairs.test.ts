import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Detector } from '../src/detect.ts';

const d = new Detector({});
const found = (text: string) => d.detect(text).map((h) => `${h.kind}:${h.value}`).sort();

// Built at run time so the value is not a literal in the source.
const PW = ['Xq7', 'mZ2p', 'Lw9v', 'Rt4k', 'Hs8'].join('');
const HIT = [`SECRET:${PW}`];

test('name/value pair: the secret name and its value in two fields of one object', () => {
  for (const s of [
    // k8s env, either order, quoted, a flow mapping, a comment after the name
    `env:\n  - name: DB_PASSWORD\n    value: ${PW}\n`,
    `env:\n- name: DB_PASSWORD\n  value: "${PW}"\n`,
    `env:\n  - value: ${PW}\n    name: DB_PASSWORD\n`,
    `env:\n  - name: DB_PASSWORD   # required\n    imagePullPolicy: Always\n    value: '${PW}'\n`,
    `env: [{name: DB_PASSWORD, value: ${PW}}]`,
    `- {name: STRIPE_API_KEY, value: ${PW}}`,
    // Render envVars, CloudFormation
    `envVars:\n  - key: JWT_SECRET\n    value: ${PW}\n`,
    `Parameters:\n  - ParameterKey: DbPassword\n    ParameterValue: ${PW}\n`,
    // ECS task definition, aws ssm get-parameter, Postman, compact and pretty
    `"environment": [{"name": "DB_PASSWORD", "value": "${PW}"}]`,
    `{\n  "name": "DB_PASSWORD",\n  "value": "${PW}"\n}`,
    `{"Parameter": {"Name": "/prod/db/password", "Type": "SecureString", "Value": "${PW}"}}`,
    `{"key": "api_key", "value": "${PW}", "type": "text"}`,
    // JSON inside a JSON string (an MCP result)
    `{"text": "[{\\"name\\": \\"DB_PASSWORD\\", \\"value\\": \\"${PW}\\"}]"}`,
    // Terraform helm_release
    `set_sensitive {\n  name  = "auth.password"\n  value = "${PW}"\n}`,
  ]) {
    assert.deepEqual(found(s), HIT, s);
  }
});

test('name/value pair: a Read of the file (line numbers) and CRLF', () => {
  const read = ['env:', '  - name: DB_PASSWORD', `    value: ${PW}`].map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n');
  assert.deepEqual(found(read), HIT);
  assert.deepEqual(found(`env:\r\n  - name: DB_PASSWORD\r\n    value: ${PW}\r\n`), HIT);
});

test('name/value pair: references, templates, weak values and other names stay', () => {
  for (const s of [
    'env:\n  - name: DB_PASSWORD\n    valueFrom:\n      secretKeyRef: {name: db, key: password}\n',
    'env:\n  - name: DB_PASSWORD\n    value: "{{ .Values.db.password }}"\n',
    'env:\n  - name: DB_PASSWORD\n    value: $(DB_PASS)\n',
    'env:\n  - name: DB_PASSWORD\n    value: changeme\n',
    'env:\n  - name: API_TOKEN_REQUIRED\n    value: "true"\n',
    'fields:\n  - name: password\n    value: hidden\n  - name: token_type\n    value: Bearer\n',
    '{"name": "password", "value": "", "type": "password"}',
    '"secrets": [{"name": "DB_PASSWORD", "valueFrom": "parameter/prod/db-password"}]',
    `env:\n  - name: LOG_LEVEL\n    value: ${PW}\n`,
  ]) {
    assert.deepEqual(found(s), [], s);
  }
});

test('name/value pair: a value is not paired across objects or with a titled name', () => {
  for (const s of [
    // the next list item's value
    `env:\n  - name: DB_PASSWORD\n    valueFrom:\n      secretKeyRef: {name: db, key: password}\n  - name: LOG_LEVEL\n    value: ${PW}\n`,
    `[{"name": "DB_PASSWORD", "valueFrom": "arn"}, {"name": "LOG_LEVEL", "value": "${PW}"}]`,
    // a child mapping's value, and a parent's
    `- name: DB_PASSWORD\n  config:\n    value: ${PW}\n`,
    `value: ${PW}\nitems:\n  - name: DB_PASSWORD\n`,
    // an Ansible task title is not a key name
    `- name: set db password\n  value: ${PW}\n`,
    // two values in one object: which goes with the name is a guess
    `{"name": "DB_PASSWORD", "value": "${PW}", "Value": "other-${PW}"}`,
  ]) {
    assert.deepEqual(found(s), [], s);
  }
});

test('name/value pair: braces around code or a YAML list are not one object', () => {
  const list = `env:\n- name: DB_PASSWORD\n  valueFrom:\n    secretKeyRef:\n      name: db\n      key: password\n- name: LOG_LEVEL\n  value: ${PW}\n`;
  for (const s of [
    `deploy() {\n  cat <<EOF\n${list}EOF\n}`,
    `function f() {\n  return \`${list}\`;\n}`,
    `Config {\n${list}}`,
    JSON.stringify({ content: list }),
    `function f() {\n  const key = "password";\n  value = ${PW};\n}`,
    `if (a) {\n  key = "token";\n  value = ${PW};\n}`,
  ]) {
    assert.deepEqual(found(s), [], s);
  }
});

test('name/value pair: a # inside a value, document markers, prose and comment lines', () => {
  const v = `${PW}#x9`;
  assert.deepEqual(found(`env:\n  - name: DB_PASSWORD\n    value: ${v}\n`), [`SECRET:${v}`]);
  assert.deepEqual(found(`env: [{name: DB_PASSWORD, value: ${v}}]`), [`SECRET:${v}`]);
  assert.deepEqual(found(`env:\n  - name: DB_PASSWORD\n    value: ${PW} # set by CI\n`), HIT);
  assert.deepEqual(found(`  - name: DB_PASSWORD\n# note\n    value: ${PW}\n`), HIT);
  for (const s of [
    `name: db_password\nkind: Secret\n---\nkind: ConfigMap\nvalue: ${PW}\n`,
    `name: db_password\nThe job failed; retrying with the cached value.\nvalue: ${PW}\n`,
  ]) {
    assert.deepEqual(found(s), [], s);
  }
});

test('name/value pair: comments, escapes and lists in the other fields keep the object', () => {
  for (const s of [
    `set {\n  # db password\n  name = "auth.password" # pw\n  // set by CI\n  /* sensitive */\n  value = "${PW}"\n}`,
    `{"key": "token", "value": "${PW}", "description": "the \\"main\\" token\\nline2 caf\\u00e9"}`,
    `{"name": "DB_PASSWORD", "value": "${PW}", "tags": []}`,
    `{\n  "name": "DB_PASSWORD",\n  "tags": [\n    "a",\n    "b"\n  ],\n  "value": "${PW}"\n}`,
  ]) {
    assert.deepEqual(found(s), HIT, s);
  }
  // after = a bare value is code, not HCL
  for (const s of [`if (a) {\n  name = 'token'\n  value = ${PW}\n}`, `{"name": "DB_PASSWORD", "value": "${PW}\\x"}`]) {
    assert.deepEqual(found(s), [], s);
  }
});

test('name/value pair: unclosed braces and many names stay linear', () => {
  let t = Date.now();
  found(('{"name": "password", ' + 'x'.repeat(300)).repeat(4000)); // 1.2MB
  assert.ok(Date.now() - t < 1500, `braces ${Date.now() - t}ms`);
  t = Date.now();
  found('- name: DB_PASSWORD\n  image: app\n'.repeat(40000)); // 1.3MB
  assert.ok(Date.now() - t < 1500, `yaml ${Date.now() - t}ms`);
  t = Date.now();
  found('name: DB_PASSWORD\nfoo: bar\n'.repeat(60000) + 'value: x\n'); // 1.6MB, names with no value near
  assert.ok(Date.now() - t < 1500, `flat ${Date.now() - t}ms`);
  t = Date.now();
  found('name: DB_PASSWORD\nvalue: x\n'.repeat(60000)); // 1.6MB, a value next to every name
  assert.ok(Date.now() - t < 1500, `dense ${Date.now() - t}ms`);
  t = Date.now();
  found('[' + '{"name":"a","value":"b"},'.repeat(80000) + '{}]'); // 2MB on one line
  assert.ok(Date.now() - t < 1500, `one line ${Date.now() - t}ms`);
});
