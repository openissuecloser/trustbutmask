// Crypto wallet addresses, AWS account IDs and MAC addresses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { restoreText, sinkFor, type RestoreContext } from '../src/restore.ts';
import { Ledger, Vault } from '../src/vault.ts';

const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);

// Public example addresses (Bitcoin genesis, BIP13/173/350 vectors, well-known contracts).
const BTC_P2PKH = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
const BTC_P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
const BTC_BECH32 = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const BTC_BECH32M = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0';
const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const ETH = '0xdAC17F958D2ee523a2206206994597C13D831ec7';

/** Change one character so the checksum no longer matches. */
const corrupt = (v: string, i: number, c: string) => v.slice(0, i) + (v[i] === c ? (c === '2' ? '3' : '2') : c) + v.slice(i + 1);

test('wallet addresses with a valid checksum', () => {
  for (const w of [BTC_P2PKH, BTC_P2SH, BTC_BECH32, BTC_BECH32.toUpperCase(), BTC_BECH32M, TRON, ETH]) {
    assert.deepEqual(kinds(w), [`WALLET:${w}`], w);
    assert.deepEqual(kinds(`입금 주소: ${w}\n`), [`WALLET:${w}`], `${w} in text`);
    assert.deepEqual(kinds(`{"to":"${w}"}`), [`WALLET:${w}`], `${w} in JSON`);
  }
});

test('wallet look-alikes: broken checksum, mixed case, hashes, zero address', () => {
  for (const s of [
    corrupt(BTC_P2PKH, 10, 'x'),
    corrupt(BTC_P2SH, 10, 'x'),
    corrupt(BTC_BECH32, 20, 'q'),
    'bc1qW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', // mixed case is invalid bech32 (rejected by the pattern)
    corrupt(TRON, 10, 'x'),
    '0x' + '0'.repeat(40),
    '0x' + 'ab12'.repeat(16), // 64-hex hash or key, not an address
    'a3f1' + 'c0de'.repeat(9), // 40-hex commit SHA without 0x
    'TestCaseForTheParserModuNumber2345', // T + 33 base58 chars: reaches the checksum, which fails
  ]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

const ACCT = '1234' + '5678' + '9012';

test('AWS account IDs in ARNs, ECR hosts and account/owner keys', () => {
  assert.deepEqual(kinds(`arn:aws:iam::${ACCT}:role/deploy`), [`AWS_ACCOUNT:${ACCT}`]);
  assert.deepEqual(kinds(`arn:aws-cn:sqs:cn-north-1:${ACCT}:jobs`), [`AWS_ACCOUNT:${ACCT}`]);
  assert.deepEqual(kinds(`docker push ${ACCT}.dkr.ecr.ap-northeast-2.amazonaws.com/app:1`), [`AWS_ACCOUNT:${ACCT}`]);
  assert.deepEqual(kinds(`https://${ACCT}.signin.aws.amazon.com/console`), [`AWS_ACCOUNT:${ACCT}`]);
  for (const s of [`"Account": "${ACCT}"`, `AWS_ACCOUNT_ID=${ACCT}`, `"OwnerId": "${ACCT}",`, `account_id: ${ACCT}`]) {
    assert.deepEqual(kinds(s), [`AWS_ACCOUNT:${ACCT}`], s);
  }
});

test('AWS account IDs in CLI flags, CDK, IAM principals, ECR and PHP', () => {
  for (const s of [
    `aws organizations describe-account --account-id ${ACCT}`,
    `--account-id=${ACCT}`,
    `cdk bootstrap aws://${ACCT}/ap-northeast-2`,
    `"Principal": {"AWS": "${ACCT}"}`,
    `"Principal": {"AWS": ["${ACCT}"]}`,
    `"registryId": "${ACCT}"`,
    `'account_id' => '${ACCT}',`,
    `allowed_account_ids = ["${ACCT}"]`,
    `AWS: '${ACCT}'`,
    `aws ec2 describe-images --owners ${ACCT}`,
    `--source-account ${ACCT}`,
    `CDK_DEFAULT_ACCOUNT=${ACCT}`,
  ]) {
    assert.deepEqual(kinds(s), [`AWS_ACCOUNT:${ACCT}`], s);
  }
});

test('AWS account IDs: every item of a list, multi-line too', () => {
  const other = '2109' + '8765' + '4321';
  const both = [`AWS_ACCOUNT:${ACCT}`, `AWS_ACCOUNT:${other}`].sort();
  for (const s of [`allowed_account_ids = ["${other}", "${ACCT}"]`, `"Principal": {"AWS": [\n  "${other}",\n  "${ACCT}"\n]}`]) {
    assert.deepEqual(kinds(s).sort(), both, s);
  }
  // The same keys as a single value: "Account" (IAM conditions), OwnerIds, Terraform owners.
  for (const s of [`"aws:SourceAccount": ["${ACCT}"]`, `"OwnerIds": ["${ACCT}"]`, `owners = ["amazon", "${ACCT}"]`, `"registryIds": ["${ACCT}"]`]) {
    assert.deepEqual(kinds(s), [`AWS_ACCOUNT:${ACCT}`], s);
  }
  assert.deepEqual(kinds(`ids = ["${ACCT}"]`), [], 'a list under another key');
  assert.deepEqual(kinds(`account_ids = ["${other}"]\nother = ["${ACCT}"]`), [`AWS_ACCOUNT:${other}`], 'not past the closing bracket');
});

test('AWS account IDs: all zeros (LocalStack) is no one\'s, one other digit still is an account', () => {
  // One form per rule: ARN, ECR host, CDK, IAM principal, account key, list item, CLI flag.
  const forms = (id: string) => [
    `arn:aws:iam::${id}:role/test`,
    `${id}.dkr.ecr.us-east-1.localhost.localstack.cloud/app`,
    `cdk bootstrap aws://${id}/us-east-1`,
    `"Principal": {"AWS": "${id}"}`,
    `AWS_ACCOUNT_ID=${id}`,
    `allowed_account_ids = ["${id}"]`,
    `--account-id ${id}`,
  ];
  for (const s of forms('0'.repeat(12))) assert.deepEqual(kinds(s), [], s);
  for (const id of ['0'.repeat(11) + '1', '1' + '0'.repeat(11)]) for (const s of forms(id)) assert.deepEqual(kinds(s), [`AWS_ACCOUNT:${id}`], s);
});

test('12-digit numbers elsewhere are not account IDs', () => {
  for (const s of [ACCT, `order_id=${ACCT}`, `arn:aws:s3:::bucket-${ACCT}`, `"Account": "${ACCT}9"`, `ts=${ACCT}.5`]) {
    assert.deepEqual(kinds(s), [], s);
  }
});

test('MAC addresses', () => {
  for (const m of ['3c:22:fb:9a:01:7e', '3C-22-FB-9A-01-7E']) {
    assert.deepEqual(kinds(`ether ${m} txqueuelen 1000`), [`MAC:${m}`], m);
  }
});

test('MAC addresses: dropped leading zeros (macOS arp -a) and after a name and colon', () => {
  const short = ['a4', '83', 'e7', '2', '4', '6'].join(':');
  assert.deepEqual(kinds(`? (host1) at ${short} on en0 ifscope [ethernet]`), [`MAC:${short}`]);
  const full = ['a4', '83', 'e7', '12', '34', '56'].join(':');
  assert.deepEqual(kinds(`src_mac:${full}`), [`MAC:${full}`]);
  assert.deepEqual(kinds(`iface=en:${full}`), [`MAC:${full}`]);
  assert.deepEqual(kinds(`eth0:${full}`), [`MAC:${full}`]);
  const hy = ['A4', '83', 'E7', '12', '34', '56'].join('-');
  assert.deepEqual(kinds(`cafe:${hy}`), [`MAC:${hy}`], 'the hyphen form cannot be an IPv6 tail');
  const three = ['a4', '83', 'e7', '2', '4', '6'].join(':');
  assert.deepEqual(kinds(three), [`MAC:${three}`], 'exactly three two-digit groups');
});

test('MAC look-alikes: broadcast, mixed separators, fingerprints, times, IPv6', () => {
  for (const s of [
    'ff:ff:ff:ff:ff:ff',
    '00:00:00:00:00:00',
    '3c:22-fb:9a:01:7e',
    'SHA1 Fingerprint=' + Array(20).fill('ab').join(':'),
    '12:34:56',
    'fe80::' + ['1c2b', '3cff', 'fe4d', '5e6f'].join(':'), // IPv6 link-local
    ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', '11', '22'].join(':'), // eight groups: not a MAC
    'fe80::' + ['a4', '83', 'e7', '12', '34', '56'].join(':'), // IPv6 tail after ::
    '2001:db8:' + ['a4', '83', 'e7', '12', '34', '56'].join(':'), // IPv6 tail after a hex group
    '1:2:3:4:5:6', // mostly one-digit groups
    'a:b:c:d:' + 'ee:ff', // only two two-digit groups
    '1:2:' + '33:44:55:6', // short groups and no hex letter: numbers, not a MAC
    'x.ab:' + ['a4', '83', 'e7', '12', '34', '56'].join(':'), // after a dotted name
    ['10', '1', '2', '3'].join('.') + ':' + ['a4', '83', 'e7', '12', '34', '56'].join(':'), // after an IPv4
    '2001:db8:abcde:' + ['a4', '83', 'e7', '12', '34', '56'].join(':'), // after a long hex group
    '0:0:0:0:0:0',
  ]) {
    assert.deepEqual(kinds(s).filter((k) => k.startsWith('MAC')), [], s);
  }
});

test('new kinds follow the default restore policy: local tools yes, network commands no', () => {
  const vault = new Vault();
  const ledger = new Ledger();
  const wallet = vault.add(TRON, 'WALLET', { basis: 'shape' });
  const acct = vault.add(ACCT, 'AWS_ACCOUNT', { basis: 'shape' });
  const ctx: RestoreContext = { vault, ledger, labels: new Set([wallet, acct]) };
  assert.equal(restoreText(`${wallet} ${acct}`, sinkFor('Write'), ctx), `${TRON} ${ACCT}`);
  assert.equal(restoreText(acct, sinkFor('Bash', { command: `grep ${acct} infra.tf` }), ctx), ACCT);
  const push = `docker push ${acct}.dkr.ecr.ap-northeast-2.amazonaws.com/app`;
  assert.equal(restoreText(push, sinkFor('Bash', { command: push }), ctx), push, 'third-party network tool: left as a label');
});
