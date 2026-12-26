import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Detector } from '../src/detect.ts';
import { assertLinear } from './linear.ts';

const d = new Detector({});
const found = (text: string) => d.detect(text).map((h) => `${h.kind}:${h.value}`).sort();

// Values a key word must be next to; in a table that word is the column header.
const PW = 'Hunter2024x';
const PASSPORT = 'M12345678';
const ACCOUNT = '110-123-456789';
const HEALTH = '12345678901';
const LICENSE = '112233333344';
const ALL = [`SECRET:${PW}`, `PASSPORT:${PASSPORT}`, `BANK_ACCOUNT:${ACCOUNT}`, `HEALTH_INS:${HEALTH}`, `DRIVER_LICENSE:${LICENSE}`].sort();

test('table: a keyed value is found below its column header in CSV, TSV, Markdown and psql output', () => {
  const header = ['id', 'password', 'passport', 'bank_account', 'health_insurance', 'driver_license'];
  const row = ['1', PW, PASSPORT, ACCOUNT, HEALTH, LICENSE];
  assert.deepEqual(found(`${header.join(',')}\n${row.join(',')}\n`), ALL);
  assert.deepEqual(found(`${header.join('\t')}\n${row.join('\t')}\n`), ALL);
  assert.deepEqual(found(`| ${header.join(' | ')} |\n|${header.map(() => '---').join('|')}|\n| ${row.join(' | ')} |\n`), ALL);
  assert.deepEqual(found(` ${header.join(' | ')}\n${header.map(() => '----').join('+')}\n ${row.join(' | ')}\n(1 row)\n`), ALL);
});

test('table: Korean headers, quoted CSV cells, spaced names and a Read of the file (line numbers)', () => {
  assert.deepEqual(found(`이름,비밀번호,여권번호,계좌번호,건강보험증번호,운전면허번호\n김,${PW},${PASSPORT},${ACCOUNT},${HEALTH},${LICENSE}`), ALL);
  assert.deepEqual(found(`"id","password"\n"1","${PW}"`), [`SECRET:${PW}`]);
  assert.deepEqual(found(`id\tbank account\n1\t${ACCOUNT}`), [`BANK_ACCOUNT:${ACCOUNT}`]);
  const read = ['id,passport', `1,${PASSPORT}`, '2,S98765432'].map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n');
  assert.deepEqual(found(read), [`PASSPORT:${PASSPORT}`, 'PASSPORT:S98765432']);
});

test('table: the value checks still apply to each cell', () => {
  // Placeholders, bare counts, the Node passport library, short or empty cells.
  assert.deepEqual(found('user,password,passport\nbob,********,passport-local\nann,,x\ncid,changeme,M1'), []);
  // A token count column is not a secret; an order number is not an account.
  assert.deepEqual(found('model,input_tokens,output_tokens\nhaiku,1234,5678'), []);
  assert.deepEqual(found(`id,order_no,account\n1,${HEALTH},${ACCOUNT}`), []);
});

test('table: only rows of the same width under a header of plain names', () => {
  // Code is not a header: the cells have brackets.
  assert.deepEqual(found(`function login(user, password, token) {\n  return call(alice, ${PW}, abc)\n}`), []);
  // A list with a comma after each line: the empty cell after it makes no header.
  assert.deepEqual(found('  redactUrlPasswordMatcher,\n  redactUrlReplacementMatcherX,\n'), []);
  // A line without the delimiter ends the table; a row of another width is skipped.
  assert.deepEqual(found(`a,password\n1,2,3\nnote\n2,${PW}`), []);
  assert.deepEqual(found(`a,password\n1,2,3\n2,${PW}`), [`SECRET:${PW}`]);
  // A Read of the file stops at a line without a number.
  assert.deepEqual(found(`     1\ta,passport\nplain,${PASSPORT}`), []);
});

test('table: allow and keep apply as for any other value', () => {
  const allow = new Detector({ allow: [PW] });
  assert.deepEqual(allow.detect(`id,password\n1,${PW}`), []);
  const text = `id,password\n1,${PW}`;
  const at = text.indexOf(PW);
  assert.deepEqual(d.detect(text, (s) => s !== at), []);
  assert.deepEqual(d.detect(text, () => true).map((h) => h.value), [PW]);
});

test('table: a table read from the middle has no header and is not covered (known limit)', () => {
  assert.deepEqual(found(`customers.csv:3:2,${PASSPORT},${ACCOUNT}`), []);
});

test('table: a column about the key is not a key column (dates, names, amounts, codes)', () => {
  const ts = '2024-01-01T00:00:00Z';
  assert.deepEqual(found(` id | password_changed_at | tokenExpiresAt | reset_password_sent_at\n----+----+----+----\n  1 | ${ts} | ${ts} | ${ts}\n`), []);
  assert.deepEqual(found(`이름,여권만료일,비밀번호 변경일시\n김,${PASSPORT},${ts}`), []);
  // 입금일시, 입금액, 송금번호, 은행코드 hold numbers of an account's shape; only 계좌 / bank account count.
  assert.deepEqual(found('이름,입금일시,입금액,송금번호,은행코드\n김,20240115103000,1500000000,2024011500123,0881234567'), []);
  assert.deepEqual(found(`이름,입금계좌\n김,${ACCOUNT}`), [`BANK_ACCOUNT:${ACCOUNT}`]);
});

test('table: psql rows with an empty last cell, CSV cells with escaped quotes', () => {
  assert.deepEqual(found(` id | password | note \n----+----------+------\n  1 | ${PW} | \n(1 row)`), [`SECRET:${PW}`]);
  assert.deepEqual(found(`id,note,password\n1,"a ""b"", c",${PW}`), [`SECRET:${PW}`]);
});

test('table: SQL and prose are not headers; other output under a header ends the table', () => {
  assert.deepEqual(found('SELECT id, password FROM users\nWHERE a = 1, b2c3d4e5f6'), []);
  assert.deepEqual(found(`id,password\n1,2,3\n4,5,6\n7,8,9\nx,${PW}`), []);
});

test('table: a long rule-like line stays linear', () => {
  assertLinear((n) => {
    const s = `id,password\n${'-'.repeat(n)} end`;
    return () => d.detect(s);
  }, 200000);
});

test('table: long runs of blanks before a header or inside a cell, and a line of selects, stay linear', () => {
  const lines: [string, (n: number) => string][] = [
    ['blanks before a header', (n) => `${' '.repeat(n)}x,password\n`],
    ['blanks after a bracket', (n) => `[${' '.repeat(n)}x,password\n`],
    ['blanks inside a header cell', (n) => `password,a${' '.repeat(n)}b\n`],
    ['selects without a from', (n) => `x ${'select '.repeat(n / 7)},password\n`],
  ];
  for (const [label, line] of lines) {
    assertLinear((n) => {
      const s = line(n);
      return () => d.detect(s);
    }, 200_000, label);
  }
});

test('table: a BOM, notes in brackets, Markdown emphasis, spaced names, an empty index column', () => {
  const bom = String.fromCodePoint(0xfeff);
  assert.deepEqual(found(`${bom}name,passport\nkim,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`     1\t${bom}name,passport\n     2\tkim,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`이름,연락처(휴대폰),여권번호\n김,x,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`| **Name** | **Passport** |\n|---|---|\n| k | ${PASSPORT} |`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`Order ID,Customer Full Legal Name,Passport\n1,x,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`,name,passport\n0,kim,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
});

test('table: a secret column takes the cell whole; dates, numbers and variable names are not secrets', () => {
  const amp = ['abc', '12345XY'].join('&');
  assert.deepEqual(found(`id,password\n1,${amp}`), [`SECRET:${amp}`]);
  assert.deepEqual(found('name,pwdLastSet,token_issued\nkim,2024-01-01T00:00:00Z,2024-01-02 10:00:00'), []);
  assert.deepEqual(found('model,tokens_used\nh,12345.678'), []);
  assert.deepEqual(found('| Name | Secret |\n|---|---|\n| a | OAUTH2_CLIENT_SECRET |'), []);
  assert.deepEqual(found('test,pass\nTestLogin2,1'), []);
  assert.deepEqual(found('name,api_key_last4,token_prefix\nkim,ab12,tok9x'), []);
});

test('table: grep output with the header line in it (file and line, line alone, context lines)', () => {
  const want = [`BANK_ACCOUNT:${ACCOUNT}`, `PASSPORT:${PASSPORT}`];
  assert.deepEqual(found(`c.csv:1:id,passport,bank_account\nc.csv:2:1,${PASSPORT},${ACCOUNT}`), want);
  assert.deepEqual(found(`/data/my-2-file.csv:1:id,passport,bank_account\n/data/my-2-file.csv-4-1,${PASSPORT},${ACCOUNT}`), want);
  assert.deepEqual(found(`1:id\tpassport\tbank_account\n7:1\t${PASSPORT}\t${ACCOUNT}`), want);
  // grep -C: a context header that also reads as a plain one (c.csv-1-passport is a name), -- between groups.
  assert.deepEqual(found(`c.csv-1-passport,bank_account,id\nc.csv-2-x,y,z\n--\nc.csv:9:${PASSPORT},${ACCOUNT},1`), want);
  // rg --vimgrep (a column after the line), absolute paths with a space (the Grep tool), Windows.
  assert.deepEqual(found(`c.csv:1:1:id,passport,bank_account\nc.csv:2:1:1,${PASSPORT},${ACCOUNT}`), want);
  assert.deepEqual(found(`/Users/me/My Drive/c.csv:1:id,passport,bank_account\n/Users/me/My Drive/c.csv:2:1,${PASSPORT},${ACCOUNT}`), want);
  assert.deepEqual(found(`C:\\x\\c.csv:1:id,passport,bank_account\nC:\\x\\c.csv:2:1,${PASSPORT},${ACCOUNT}`), want);
  // A BOM after the prefix (Excel CSV).
  assert.deepEqual(found(`c.csv:1:${String.fromCodePoint(0xfeff)}id,passport\nc.csv:2:1,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
});

test('table: lines that almost read as a grep prefix stay linear', () => {
  const lines: [(k: number) => string, number][] = [
    [(k) => `${'a-'.repeat(k)}a,password\n`, 299],
    [(k) => `${'a-1'.repeat(k)}x,password\n`, 100],
  ];
  for (const [line, k] of lines) {
    // More lines, and longer lines.
    assertLinear((n) => {
      const s = line(k).repeat(n);
      return () => d.detect(s);
    }, 4000, line(3));
    assertLinear((n) => {
      const s = line(n).repeat(400);
      return () => d.detect(s);
    }, k * 4, line(3));
  }
});

test('table: grep over CSV keeps far matches; over Markdown only the lines right below; times and dated files', () => {
  // A CSV file is one table: a match far below the header is still a row of it.
  assert.deepEqual(found(`c.csv:1:id,passport\nc.csv:57:1,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  // A Markdown file holds many tables: a row of another table far below is not under this header.
  const token = ['Ab', 'cd', 'EfGh', '1234', 'Ijkl'].join('');
  assert.deepEqual(found(`docs/a.md:3:| Option | Token | Note |\ndocs/a.md:90:| x | ${token} | y |`), []);
  assert.deepEqual(found(`docs/a.md-3-| Option | Token | Note |\ndocs/a.md-4-|---|---|---|\ndocs/a.md:5:| x | ${token} | y |`), [`SECRET:${token}`]);
  // A clock time is not a file and line (12:30:45,… was file 12, line 30).
  const pw = ['Pa', 'ss', 'w0rd', '!', 'Xy9'].join('');
  assert.deepEqual(found(`12:30:45,login,password\n12:31:02,kim,${pw}`), []);
  assert.deepEqual(found(`2024-11-30T12:30:45,login,password\n2024-11-30T12:31:02,kim,${pw}`), []);
  assert.deepEqual(found(`2024/11/30 12:30:45.123,login,password\n2024/11/30 12:31:02.456,kim,${pw}`), []);
  // A dated file name in a context line stays whole.
  assert.deepEqual(found(`/data/2024-11-30.csv-1-id,passport\n/data/2024-11-30.csv:2:1,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
});

test('table: a list of names is no table (rows repeating the "header", key-named cells, numbers)', () => {
  // Seen in real transcripts: a list of rule names. The first line repeats in the rows below, so it is a row.
  const rules = ['grafana-api-key', 'hashicorp-tf-api-token', ['acme', 'secret', 'key'].join('-'), 'gitlab-session-cookie'];
  assert.deepEqual(found(rules.map((r) => `prefix\tbare\t${r}`).join('\n')), []);
  assert.deepEqual(found(rules.map((r) => `prefix | named | ${r}`).join('\n')), []);
  // A cell that is itself a name with a key word in it is a name, not the value.
  assert.deepEqual(found(`kind,secret\nslack,SlackBotToken\nacme,${['acme', 'secret', 'key'].join('-')}\ndb,db_password`), []);
  // Key-named ids under an id-named column are skipped cell by cell (the table is kept).
  assert.deepEqual(found(`case\tAnthropicApiKey\nx\tSlackUserToken\ny\tGithubAppSecret\nz\t${['linear', 'api', 'key'].join('-')}`), []);
  // An id-shaped first row keeps the table: a UUID, an app password, a passphrase, a placeholder.
  const uuid = ['3fab', 'cdef', 'b1c2', 'd3e4f5a6b7c8'].join('-');
  const app = ['abcd', 'efgh', 'ijkl', 'mnop'].join('-');
  for (const v of [uuid, app, 'TigerMoonlightRiver', ['your', 'api', 'key'].join('-')]) {
    assert.ok(found(`mail\tapi-key\n${['a', 'example.test'].join('@')}\t${v}\n${['b', 'example.test'].join('@')}\t${PW}`).includes(`SECRET:${PW}`), v);
  }
  // The same names as real columns over values: ORMs name columns so (Prisma, Mongo), and kebab CSV headers.
  for (const col of ['resetPasswordToken', 'stripeApiKey', 'twoFactorSecret', 'api-key', 'client-secret', 'aws_secret_access_key', 'ApiKey', 'password']) {
    assert.deepEqual(found(`host\t${col}\ndb1\t${PW}`), [`SECRET:${PW}`], col);
    assert.deepEqual(found(` id | email | ${col}\n----+-------+----\n  1 | a | ${PW}\n(1 row)`), [`SECRET:${PW}`], `psql ${col}`);
  }
  assert.deepEqual(found(`id,passport-no\n1,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  assert.deepEqual(found(`id,bank-account\n1,${ACCOUNT}`), [`BANK_ACCOUNT:${ACCOUNT}`]);
  // A number is no column name: "41 | kind | token" is a row.
  assert.deepEqual(found(`41 | kind | token\n43 | username | ${PW}`), []);
  // A real table still is one, and a random token is no name.
  const tok = ['A1b2', 'C3d4', 'E5f6', 'G7h8'].join('_');
  assert.deepEqual(found(`kind,secret\nslack,${tok}\ndb,${PW}`), [`SECRET:${PW}`, `SECRET:${tok}`].sort());
});

test('table: what a list check must not drop (passwords with digits, values echoing a column name, years)', () => {
  // A capitalized passphrase joined by - is not a name; a test or .NET name joined by _ is.
  const phrase = ['Copper', 'Falcon', 'Secret'].join('-');
  assert.deepEqual(found(`host,password\ndb1,${phrase}`), [`SECRET:${phrase}`]);
  for (const n of [['Should', 'Reject', 'Expired', 'Token'].join('_'), ['ConnectionStrings', 'DbPassword'].join('__')]) {
    assert.deepEqual(found(`case,password\nx,${n}`), [], n);
  }
  // A digit run before a capital word makes a value too; before a lowercase word it is a name (2fa).
  const lead = ['Blue', '7Tiger', 'Pass'].join('_');
  assert.deepEqual(found(`host,password\ndb1,${lead}`), [`SECRET:${lead}`]);
  // A password or token with digits in a word is not a name, even with a key word in it.
  for (const v of [['prod', 'token', 'Xq7Lm9Rt2'].join('_'), ['Super', 'Secret', '7731'].join(''), ['Blue', 'Pass', 'Tiger', '4417'].join('-')]) {
    assert.deepEqual(found(`host,password\ndb1,${v}`), [`SECRET:${v}`], v);
  }
  // A cell echoing its column's name (a user column holding "user") keeps the table, and later rows too.
  assert.deepEqual(found(`host,user,password\ndb1,user,${PW}`), [`SECRET:${PW}`]);
  // A sample first row repeating the other cells still holds a value: the rows below are read.
  assert.deepEqual(found(`| service | env | password |\n|---|---|---|\n| service | env | ${PW} |\n| api | prod | ${PW}x |`), [`SECRET:${PW}`, `SECRET:${PW}x`].sort());
  // An echo row with an empty key cell, or over a passport column, keeps the table.
  assert.deepEqual(found(`host,env,password\nhost,env,\napi,prod,${PW}`), [`SECRET:${PW}`]);
  assert.deepEqual(found(`host,env,passport\nhost,env,${['your', 'secret', 'key'].join('-')}\napi,prod,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
  // A default-account table echoes its single other column in the first row.
  assert.deepEqual(found(`user,password\nuser,${PW}\nadmin,${PW}x`), [`SECRET:${PW}`, `SECRET:${PW}x`].sort());
  assert.deepEqual(found(`| username | password |\n|---|---|\n| username | ${PW} |`), [`SECRET:${PW}`]);
  // A year first is a name; a short number first is an index.
  assert.deepEqual(found(`2024,password\nx,${PW}`), [`SECRET:${PW}`]);
  assert.deepEqual(found(`user,active,password\nkim,active,${PW}\nlee,active,${PW}x`), [`SECRET:${PW}`, `SECRET:${PW}x`].sort());
  // Year columns are names; only a number first is an index.
  assert.deepEqual(found(`name,2024,password\nkim,x,${PW}`), [`SECRET:${PW}`]);
});

test('table: a key column named in spaced words (API Key, Client Key)', () => {
  for (const col of ['API Key', 'api key', 'Api Key', 'Client Key', 'Private Key', 'Access Key']) {
    assert.deepEqual(found(`host\t${col}\ndb1\t${PW}`), [`SECRET:${PW}`], col);
    assert.deepEqual(found(`| Host | ${col} |\n|---|---|\n| db1 | ${PW} |`), [`SECRET:${PW}`], `md ${col}`);
  }
  // Prose with the words apart is still no header.
  assert.deepEqual(found('Use the api, key in hand\nthen run, it'), []);
});

test('table: a key-named row inside a table of names is a row, not a header (settings docs)', () => {
  const names = ['s3BucketName', 'gpt4oMini', 'ec2InstanceType', 'oauth2ClientId'];
  for (const key of ['API Key', 'api_key', 'Client Key']) {
    const md = ['| Option | Description |', '|---|---|', '| region | The region to use |', `| ${key} | Your key from the console |`, ...names.map((n) => `| ${n} | Some setting |`)].join('\n');
    assert.deepEqual(found(md), [], `md ${key}`);
    // TSV has no rule line: a row of names under the header shows the table (a key row first is
    // not told from a real table under one line, Exported<tab>by admin).
    const tsv = ['Option\tDescription', 'region\tThe region to use', `${key}\tYour key from the console`, ...names.map((n) => `${n}\tSome setting`)].join('\n');
    assert.deepEqual(found(tsv), [], `tsv ${key}`);
    // Read output (line numbers) too.
    assert.deepEqual(found(md.split('\n').map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n')), [], `read ${key}`);
  }
  // A real table right under a paragraph, or under a data row of another width, still is one.
  assert.deepEqual(found(`Accounts below:\n| user | API Key |\n|---|---|\n| kim | ${PW} |`), [`SECRET:${PW}`]);
});

test('table: a key table right under other lines of the same width still is one', () => {
  const want = [`SECRET:${PW}`];
  // cat a.csv b.csv; a chat line with commas; a TSV export line; another table's rows.
  assert.deepEqual(found(`id,name,city\n1,kim,seoul\nuser,host,password\nkim,db1,${PW}`), want);
  assert.deepEqual(found(`Hi team, here are the creds, thanks\nuser,host,password\nkim,db1,${PW}`), want);
  assert.deepEqual(found(`Exported\tby admin\nuser\tpassword\nkim\t${PW}`), want);
  assert.deepEqual(found(`name\tcity\nname\tpassword\nkim\t${PW}`), want);
  // Stacked mysql -t boxes: the first box's rows hold data, and its closing border ends it.
  const box = ['+----+------+', '| id | name |', '+----+------+', '|  1 | kim  |', '+----+------+', '+------+----------+', '| user | password |', '+------+----------+', `| kim  | ${PW} |`, '+------+----------+'].join('\n');
  assert.deepEqual(found(box), want);
  // A Markdown table straight under another table's word rows, no blank line: its own rule line heads it.
  assert.deepEqual(found(`| a | b |\n|---|---|\n| x | y |\n| user | password |\n|---|---|\n| kim | ${PW} |`), want);
  // With a blank line between, as usual.
  assert.deepEqual(found(`| a | b |\n|---|---|\n| x | y |\n\n| user | password |\n|---|---|\n| kim | ${PW} |`), want);
  assert.deepEqual(found(`id,name\n1,kim\nname,passport\nkim,${PASSPORT}`), [`PASSPORT:${PASSPORT}`]);
});

test('table: a key column naming an algorithm or a key file is no secret', () => {
  assert.deepEqual(found('| Setting | Encryption Key |\n|---|---|\n| disk | AES-256 |\n| tls | aes_128_gcm |'), []);
  assert.deepEqual(found('| Host | Private Key |\n|---|---|\n| db1 | id_ed25519 |\n| db2 | id_rsa.pub |'), []);
});

test('table: a Markdown cell in backticks: the value is inside them', () => {
  assert.deepEqual(found(`| user | password |\n|---|---|\n| kim | \`${PW}\` |`), [`SECRET:${PW}`]);
});

test('table: grep rows of another file, out of order or without the prefix end the table', () => {
  assert.deepEqual(found(`a.csv:1:id,passport\nb.csv:2:1,${PASSPORT}`), []);
  assert.deepEqual(found(`a.csv:5:id,passport\na.csv:2:1,${PASSPORT}`), []);
  assert.deepEqual(found(`a.csv:1:id,passport\n1,${PASSPORT}`), []);
  // Without a line number it is not taken for grep: a report of "file:Name<tab>…" lines reads the same
  // (seen in real transcripts: a key-named first cell made the column a secret column).
  assert.deepEqual(found(`c.csv:id,passport\nc.csv:1,${PASSPORT}`), []);
  // The same report with line numbers, or with no prefix at all: a cell with a fraction is no column name.
  const report = ['AnthropicApiKey\ttp 1/1\tfp 3/3', 'AnthropicAdminKeyName\ttp 1/1\tfp 0/3'];
  assert.deepEqual(found(report.map((l) => `anthropic.go:${l}`).join('\n')), []);
  assert.deepEqual(found(report.map((l, i) => `anthropic.go:${i + 12}:${l}`).join('\n')), []);
  assert.deepEqual(found(report.map((l, i) => `${i + 12}:${l}`).join('\n')), []);
  assert.deepEqual(found(report.join('\n')), []);
  // rows without the column of a --vimgrep header end the table
  assert.deepEqual(found(`c.csv:1:1:id,passport\nc.csv:2:1,${PASSPORT}`), []);
});

test('table: a table inside a JSON string (escaped line breaks, the string opening and closing)', () => {
  const rows = ['id,passport,bank_account', `1,${PASSPORT},${ACCOUNT}`, `2,${PASSPORT.slice(0, -1)}9,${ACCOUNT}`];
  const json = JSON.stringify({ content: rows.join('\n') });
  assert.equal(found(json).filter((h) => h.startsWith('PASSPORT:')).length, 2);
  assert.ok(found(JSON.stringify({ content: rows.join('\r\n') })).includes(`BANK_ACCOUNT:${ACCOUNT}`));
});

test('table: the last cell of a compact JSON table; a literal \\n inside a plain cell does not split its row', () => {
  const other = PASSPORT.slice(0, -2) + '77';
  const json = JSON.stringify({ content: ['id,name,passport', `1,a,${other}`, `2,b,${PASSPORT}`].join('\n') });
  assert.ok(found(json).includes(`PASSPORT:${PASSPORT}`));
  // mysql -B writes a newline inside a value as \n: the row stays one row.
  for (const t of [`id,note,passport\n1,"a\\nb",${PASSPORT}\n2,c,${other}`, `id\tnote\tpassport\n1\ta\\nb\t${PASSPORT}\n2\tc\t${other}`]) {
    assert.ok(found(t).includes(`PASSPORT:${PASSPORT}`));
  }
});

test('table: a quoted last cell of a plain TSV or psql table keeps its quotes; [{"text":"…"}] is read', () => {
  const pw = 'Zq81' + 'mxRv02kP';
  assert.ok(found(`id\tpassword\n1\t"${pw}"`).includes(`SECRET:"${pw}"`) || found(`id\tpassword\n1\t"${pw}"`).includes(`SECRET:${pw}`));
  assert.ok(!found(`id\tpassword\n1\t"${pw}"`).includes(`SECRET:"${pw}`));
  const other = PASSPORT.slice(0, -2) + '77';
  assert.ok(found(JSON.stringify([{ text: ['id,passport', `1,${other}`, `2,${PASSPORT}`].join('\n') }])).includes(`PASSPORT:${PASSPORT}`));
});
