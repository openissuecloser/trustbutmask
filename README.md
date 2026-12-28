<!-- en-docs sources: a check fails when one of these source sections changes (npm run en-docs; * is the file's outline).
README.ko.md * = 15d77415c2e7
README.ko.md # TrustButMask = 8d120a3c2868
README.ko.md ## 왜 필요한가 = ea41c4d5995b
README.ko.md ## 무엇을 해 주나 = bf80d722f9b6
README.ko.md ### 알아서 찾는 것 = f6f15af3a4f9
README.ko.md ### 하던 대로 일하기 = 9a62bcaec8bb
README.ko.md ### 대시보드 = 82e807ec4c72
README.ko.md ### 믿고 쓸 수 있는 이유 = 2f12034ac9c6
README.ko.md ## 설치 = 53ec9b8f332f
README.ko.md ## 설치한 다음 = 4bd85c19ea9d
README.ko.md ## 팀·회사에서 쓰기 = dc52265c4b6f
README.ko.md ## 무엇을 마스킹하나 = c010bde7680b
README.ko.md ## 알려진 한계 = 4ff13337b743
README.ko.md ## 자주 묻는 질문 = 8d54bfff7a79
README.ko.md ## 문서 = 7d5294cd9605
README.ko.md ## 개발과 기여 = e1dffc6db6b6
README.ko.md ## 라이선스 = 9ebf7c327d0b
docs/detection.md ## 잡지 않는 것 = 047fe49e545b
docs/security-review.md ## 무엇을 보장하나 = f54b04345134
docs/security-review.md ## 무엇을 못 하나 = f6ea3b74dbc6
docs/security-review.md ## 데이터는 어디에 있나 = 5b4bd819175a
-->

<div align="center">

[한국어](README.ko.md)

<img src="assets/icon/icon.svg" width="96" height="96" alt="">

# TrustButMask

**A local proxy that masks personal data, passwords and company secrets<br>in the requests Claude Code sends to Anthropic, before they leave.**

[![test](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml/badge.svg)](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml)
[![version](https://img.shields.io/github/v/tag/openissuecloser/trustbutmask?sort=semver&label=version)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A524.12-339933.svg)](package.json)
[![npm dependencies](https://img.shields.io/badge/npm%20dependencies-0-brightgreen.svg)](package.json)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20WSL%20(experimental)-lightgrey.svg)

[Install](#install) · [User guide](docs/en/guide.md) · [What it masks](#what-it-masks) · [Known limits](#known-limits) · [FAQ](#frequently-asked-questions) · [Security review summary (Korean)](docs/security-review.md) · [Changelog (Korean)](CHANGELOG.md)

</div>

Just before a request leaves this computer, TrustButMask replaces values with placeholders, and in the reply it turns them back into the original values. In this document, masking does not mean covering a value with `*` for good: it means sending a placeholder in its place and restoring only a set range of the reply to the original values ([restore policy (Korean)](docs/how-it-works.md#복원-정책)). One install script makes it work with no setup, and you use Claude Code as before. It is **a tool that reduces leaks**, not a complete block, and what it cannot do is spelled out in [Known limits](#known-limits).

> It works with Claude Code (terminal and IDE extensions) set up to send directly to the Anthropic API (subscription login or API key). In the Claude desktop app, you can use Cowork and the Code tab once you change the connection in the app ([Using Cowork](docs/en/guide.md#using-cowork-in-the-claude-desktop-app)). Setups that go through a cloud provider such as Bedrock, Vertex AI or Foundry, and the web app, are not covered.
>
> Country-specific formats (ID numbers, phone numbers written without `+`, addresses, vehicle plates, domestic bank accounts) are found in their Korean forms, for the US, only Social Security numbers, ITINs, EINs, passport numbers, Medicare numbers, bank account numbers and phone numbers, for India, only Aadhaar numbers, PANs, GSTINs, voter ID numbers, UPI IDs, passport numbers, bank account numbers and mobile numbers, and for the UK, only National Insurance numbers, NHS numbers, VAT numbers, driving licence numbers, Unique Taxpayer References (UTR), passport numbers, bank account numbers and mobile numbers, and for Australia, only Tax File Numbers (TFN), Australian Business Numbers (ABN), Medicare numbers, Individual Healthcare Identifiers (IHI), bank account numbers and mobile numbers, and for Canada, only Social Insurance Numbers (SIN), Business Numbers (BN), Ontario, British Columbia and Quebec health card numbers, passport numbers and bank account numbers. Emails written in plain ASCII, IPs, card numbers, passwords and keys are found in any language ([What it masks](#what-it-masks)).

**① What you paste into Claude Code**

```text
Project Falcon deploy is failing. Log:
DB_PASSWORD=hunter2-prod times out connecting to db.acme-internal.example.com
Customer contact: 010-1234-5678
```

**② What Anthropic receives** (the password and phone number with no setup; Project Falcon after adding it as a word to mask, and the company domain after adding it as a domain to mask)

```text
⟦DICT_1⟧ deploy is failing. Log:
DB_PASSWORD=⟦SECRET_1⟧ times out connecting to ⟦DOMAIN_2⟧
Customer contact: ⟦PHONE_1⟧
```

**③ The reply you see** (restored to the original values)

```text
First check that port 5432 on db.acme-internal.example.com is open in the firewall.
```

The same value always turns into the same placeholder, so Claude can follow which value was used where and answer without knowing the original value.

```mermaid
flowchart LR
    CC["Claude Code"] -- "Request with original values" --> P
    subgraph PC["This computer"]
        P["TrustButMask<br>127.0.0.1:9608"]
        V[("Remembered values<br>stored encrypted")]
        P <--> V
    end
    P -- "Request masked with placeholders" --> A["Anthropic API"]
    A -- "Reply with placeholders" --> P
    P -- "Reply restored to original values" --> CC
```

The processing steps and the restore range in detail are in [how it works (Korean)](docs/how-it-works.md).

<p align="center">
  <img src="assets/screenshot-en.png" width="720" alt="TrustButMask dashboard overview: cards for Masked values, Values seen in excluded files, Possible missed values, and Blocked & errors, counted by type and by category"><br>
  <sub>The local dashboard: see what was masked and what was not sent, and edit words to mask and masking exceptions right there.</sub>
</p>

## Why you need it

- Claude Code does not send only what you paste. The `.env` files, config files, logs, command output and screenshots it reads while working also go into requests as they are.
- No one can check and filter all of that by hand every time.
- Blocking `.env` reads in the permission settings does not stop values mixed into logs, command output or pasted text. TrustButMask masks content at the point where the request goes out, wherever it came from (images and PDFs cannot have only the text inside them replaced, so files where a value shows are left out of the request).

## What it does

### Finds values on its own

- **With no setup**: it finds 100 or so kinds of service keys, Korean resident registration numbers, phone numbers, cards and bank accounts, emails and addresses, IPs, crypto wallets, and messenger and social media account addresses. Add code names and client names as words to mask, and company domains as domains to mask ([full list](#what-it-masks)). Country-specific formats are Korean, plus US Social Security numbers, ITINs, EINs, passport numbers, Medicare numbers, bank account numbers and phone numbers, Indian Aadhaar numbers, PANs, GSTINs, voter ID numbers, UPI IDs, passport numbers, bank account numbers and mobile numbers, UK National Insurance numbers, NHS numbers, VAT numbers, driving licence numbers, Unique Taxpayer References, passport numbers, bank account numbers and mobile numbers, Australian Tax File Numbers, Australian Business Numbers, Medicare numbers, Individual Healthcare Identifiers, bank account numbers and mobile numbers, and Canadian Social Insurance Numbers, Business Numbers, Ontario, British Columbia and Quebec health card numbers, passport numbers and bank account numbers.
- **Even screenshots, PDFs and QR codes**: once you install the OCR inspector (`trustbutmask inspector-setup`), it reads the text in images and PDFs and decodes QR codes too. If a value to mask shows, such as the secret key in the QR code of a two-factor authentication setup screen, it leaves out only that file (or, if you set it to, sends images with only those spots redacted in black). It also removes most hidden metadata, such as where a photo was taken (GPS) and the author.
- **Encoded values too**: it decodes values written with URL encoding, escapes or HTML entities, and values mixed with terminal color codes, and finds them.
- **A value masked once stays masked**: from then on it is masked even when it shows up alone, without context (it may miss one that comes back in a different shape).
- **Import from project and credential files**: when turned on, it takes strong, secret-looking values from project secret files such as `.env` and from credential files such as `~/.aws/credentials`, and remembers them, so they are masked even when they first show up in a log without a name (short or common passwords are not imported).

### Work as you always do

- **Replies show original values**: the replies on screen and file writes and edits get the original values back. `ssh` and `curl` commands that connect only to a masked company domain get the original address back too, so server work goes on.
- **Passwords stay out of commands**: when Claude tries to run a command with a password in it, the hook stops it. Claude usually switches by itself to reading it from an environment variable or a file.
- **The cache keeps working**: the same content is masked the same way every turn, so the prompt cache is used as before.

### Dashboard

See how many times what was masked, and how a sentence gets masked, in the local dashboard (the screen above), and edit words to mask and masking exceptions right there. Open it with `trustbutmask dashboard --open`.

### Why you can trust it

- **It fails closed**: if an error occurs or TrustButMask is off, the request fails; it does not go out without masking. Just before sending, it scans the newly masked parts once more (the final check), and blocks the request if a value it knows is still there.
- **It keeps everything on this computer**: remembered values are encrypted and stored only on this computer, and the key is kept by default in the OS key store (macOS Keychain, Linux keyring and so on). See "Where data is kept" below. It sends no update checks or usage stats.
- **You can read it**: it is a Node program with no npm dependencies, under the MIT license. You install it with `git clone`, so you can see exactly what runs. The only exceptions are the OCR inspector and AI watch mode (off by default), which use Python packages pinned by version and hash and downloaded models. AI watch mode has a detection model running on this computer read again the text that was sent, so it sends no text outside (where the models come from: [models used (Korean)](docs/model-shadow.md#쓰는-모델)).
- **It was measured**: when a real Claude Code session read a project seeded with fake values, none of the 53 values it detects went out. The same kind of leak check, without calling the API, is part of `npm test` (CI included). Detection rates and what it misses, measured with Korean, English and Indian-language (Hindi and others) personal data corpora made by others and with secret data from public code, are published too ([leak measurement results (Korean)](docs/benchmark.md)).

<details>
<summary><b>Where data is kept</b></summary>

| Data | Location | Protection |
|---|---|---|
| Remembered values and their placeholders (the vault file) | `~/.local/state/trustbutmask/vault.bin` | AES-256-GCM. The key is in the macOS Keychain, the Linux Secret Service, or, in WSL without a keyring, `vault.dpapi` encrypted with Windows DPAPI (programs running as the same Windows user can open it). Without a key store, values are kept in memory only (or, if you choose, in a key file, which protects less). The file also holds why each value was masked (a short reason name) and its types |
| Config (words and domains to mask, masking exceptions) | `~/.config/trustbutmask/config.json` | Plain text. Saved from the dashboard with permissions 0600. Values you mark **Don't mask** in the dashboard are written here as masking exceptions as they are, even passwords, keys and card numbers |
| Stats and records | Next to the vault file: `stats.json`, `activity.json`, `numbering.json`, `held-files.json` | Counts per placeholder, blocks and errors with fixed reasons and diagnostics (types and positions), excluded and redacted files with HMACs of the values. No values |
| AI watch mode candidates (off by default) | `shadow.bin` next to the vault file | AES-256-GCM. Values that seem to have gone out without masking, with 30 characters of text around them |
| Images and PDFs left out, images redacted with `"redact"` | Memory only | Files left out, and redacted ones with the image sent: kept until reset, forget all or restart. Redacted images (the values found covered, the rest as the original): kept until restart or until images are turned off. Never written to disk |
| Dashboard token, request token | `dashboard.token`, `request.token` next to the vault file; the request token also in Claude Code's settings.json | 0600. They keep out other OS users on the same PC |
| Install records | `~/.local/state/trustbutmask/installed-*`, `update-pending` | What the install script added, so that uninstall removes only that. No values |
| Screen language | `~/.local/state/trustbutmask/language` | 0600. `ko` or `en`. No values |
| Log | macOS `~/Library/Logs/trustbutmask.log`, Linux journald | Counts, timings, fixed reasons. No masked values, but some error messages may hold file paths (your user name) or parts of the config or of text it read |

TrustButMask itself talks to only one place outside: the upstream you set (by default `https://api.anthropic.com`). There are no update checks, remote collection or analytics.

Claude Code itself keeps conversations on this computer in plain text (`~/.claude/projects/`, `~/.claude/history.jsonl`, auto memory). They hold the original text and the restored replies, so real values remain there. How to clean them up: [Cleaning up local conversation history](docs/en/guide.md#cleaning-up-local-conversation-history). Uninstalling with `--purge` deletes the vault file, key, tokens and config file, but not this history. The full table is in [where data is kept (Korean)](docs/security-review.md#데이터는-어디에-있나).

</details>

Read [Known limits](#known-limits) before you use it. Security staff bringing it into a team should start with the [security review summary (Korean)](docs/security-review.md) and [Using it in a team or company](#using-it-in-a-team-or-company).

## Install

macOS or Linux (WSL included), Node 24.12 or later (for 25, 25.4 or later).

```sh
git clone https://github.com/openissuecloser/trustbutmask.git && cd trustbutmask
node scripts/install.mjs
```

Restart any Claude Code sessions that were open, and you are done. When a session starts, you should see this line. The install script also creates a `trustbutmask` command you can use from any folder (`~/.local/bin`; for the list of commands, `trustbutmask help`).

```text
🟢 TrustButMask: Protected. Masking personal data and secrets before sending (127.0.0.1:9608)
```

- **If you work with images or PDFs**, also run `trustbutmask inspector-setup` (it needs Python 3.11 or later or [uv](https://docs.astral.sh/uv/); on Linux also bubblewrap). It reads the text and QR codes in files and leaves out only the files where a value to mask shows. Without it, every image and PDF is left out, and a notice shows below the session start line ([Sending images and PDFs](docs/en/guide.md#sending-images-and-pdfs)).
- The VS Code extension does not show the line above. Check by opening the dashboard with `trustbutmask dashboard --open` ([Checking that it works](docs/en/guide.md#checking-that-it-works)).
- **Update**: `trustbutmask update`. It shows the new version and anything you need to do, and after downloading, installs again with the options you installed with. If you installed with 0.8.0 or earlier and do not have this command, this one time run `git pull` in the cloned folder, then run the install script again with the options and environment variables you installed with (that creates the command; [Updating](docs/en/guide.md#updating)).
- **Disconnect for a while**: without uninstalling, disconnect Claude Code from the proxy in the dashboard's **Manage** tab or with `trustbutmask disconnect`. From newly opened sessions on, requests skip the proxy and go out without protection. Reconnect with `trustbutmask connect` ([Disconnecting the proxy for a while](docs/en/guide.md#disconnecting-the-proxy-for-a-while)).
- **Uninstall**: run `trustbutmask uninstall`, then restart your Claude Code sessions. Remembered values and the config file stay. To delete the vault file, the key and the config file too, uninstall with `uninstall --purge` ([Deleting the vault file and key](docs/en/guide.md#deleting-the-vault-file-and-key)).

<details>
<summary><b>Requirements in detail</b></summary>

- Node 24.12 or later (for 25, 25.4 or later). Node installed with nvm or fnm works too. With an older version, it shows the install command of the installer on this computer (nvm, fnm or Homebrew) and stops. If none of the three is there, it points you to nodejs.org. The nodejs of Linux distribution packages (apt and so on) is usually too old to use. Even at 24.12 or later, a Node without the fix for the regex modifier bug (before 26.14 and so on) sometimes handles `(?i:…)` in regex words to mask wrongly, so the install script warns about it ([install script (Korean)](docs/operations.md#설치-스크립트)).
- On Linux, `secret-tool` (package `libsecret-tools`) is needed to keep the key. Without it, TrustButMask runs with memory only, and the install script and the session start line tell you so (in WSL without a keyring, Windows DPAPI is used instead).
- If you already use a company LLM gateway, put its address in `upstream` in the config ([configuration (Korean)](docs/configuration.md#upstream)). If `ANTHROPIC_BASE_URL` in settings.json already points to another address, the install script does not change it and only warns. Move that address to `upstream`, remove it from settings.json, then run the install script again.
- Run the install script and commands that change the install, such as `trustbutmask update`, `connect` and `disconnect`, without sudo, as the user who uses Claude Code. Run with sudo, they could not protect that user's Claude Code, so they stop ([install script (Korean)](docs/operations.md#설치-스크립트)).
- The install script registers the absolute paths of this folder and of the node you use now. Do not keep it in a folder you will delete later. If you moved the folder, run the install script again. If the folder or that node is gone, the session start line and the `trustbutmask` command tell you so.
- The OCR inspector downloads the OCR models once, the first time. A running TrustButMask reads the next file without a restart. Only the OCR inspector and AI watch mode (which shares its Python environment) use Python packages, pinned by version and hash (for the OCR inspector, [why and how it is confined (Korean)](docs/binary-inspect.md#의존성-예외를-둔-이유와-가둔-방법); for AI watch mode, [how it is confined (Korean)](docs/model-shadow.md#모델-프로세스)).
- What has been checked: macOS on a real device, Linux with real systemd and keyring in CI, WSL with unit tests only (experimental).
- What the install script changes, its options and the differences by platform are in [operations (Korean)](docs/operations.md#설치-스크립트).

</details>

<details>
<summary><b>Trying it without installing</b></summary>

```sh
npm start    # terminal 1: TrustButMask (keep it open)
# terminal 2: connect with the request token (TrustButMask creates it on its first start)
ANTHROPIC_CUSTOM_HEADERS="x-trustbutmask-auth: $(cat ~/.local/state/trustbutmask/request.token)" ANTHROPIC_BASE_URL=http://127.0.0.1:9608 claude
```

- This way has no [hook that checks for leftover placeholders (Korean)](docs/operations.md#자리표시자-잔존-검사-훅), so the restore policy is not complete. If you will keep using it, install it.
- Even a trial creates the key, the vault file and the dashboard token ([how to delete them](docs/en/guide.md#deleting-the-vault-file-and-key)).

</details>

## After installing

Settings are optional. Automatic detection works even if you add nothing. Settings, stats and the masking preview are in the dashboard (`trustbutmask dashboard --open`).

| To do | Guide |
|---|---|
| Add code names, client names and domains | [Adding company secrets](docs/en/guide.md#adding-company-secrets) |
| Import passwords from `.env` and credential files | [Importing passwords from secret files](docs/en/guide.md#importing-passwords-from-secret-files) |
| When you need to send screenshots or PDFs | [Sending images and PDFs](docs/en/guide.md#sending-images-and-pdfs) |
| When a value that need not be masked is masked | [When values are masked by mistake](docs/en/guide.md#when-values-are-masked-by-mistake) |
| When a request is blocked or fails | [If something is blocked](docs/en/guide.md#if-something-is-blocked) |
| Managing with a config file | [Config file](docs/en/guide.md#config-file), all keys in [configuration (Korean)](docs/configuration.md) |

## Using it in a team or company

- **Security review**: what it guarantees and what it cannot do, where data is kept, and the attack surface are collected on one page in the [security review summary (Korean)](docs/security-review.md). The essentials are in [Known limits](#known-limits) and "Where data is kept" above.
- **Shared word list**: keep company code names, client names and internal domains in one shared file that everyone loads. The shared file can hold only lists, so it cannot change settings such as the API address ([team shared settings (Korean)](docs/configuration.md#팀-공용-설정-include)).
- **Apply to every PC**: use managed settings to make Claude Code on every PC go through the proxy (the desktop app separately, in the app's connection settings), and turn off traffic that does not go through the proxy, such as `/feedback`. Start TrustButMask on each PC with the install script ([managed settings (Korean)](docs/configuration.md#프록시를-거치게-강제하기-관리-설정)).
- The rollout order and how to check each step are in [recommended settings for rollout (Korean)](docs/security-review.md#도입할-때-권하는-설정).

## What it masks

ID and business numbers are Korean formats, US Social Security numbers (SSN), ITINs, EINs, passport numbers and Medicare numbers (MBI), Indian Aadhaar numbers, PANs, GSTINs, voter ID numbers and passport numbers, and UK National Insurance numbers (NINO), NHS numbers, VAT numbers, driving licence numbers, Unique Taxpayer References (UTR) and passport numbers, and Australian Tax File Numbers (TFN), Australian Business Numbers (ABN), Medicare numbers and Individual Healthcare Identifiers (IHI), and Canadian Social Insurance Numbers (SIN), Business Numbers (BN), health card numbers (Ontario, British Columbia, Quebec) and passport numbers, and bank account numbers are found in Korean formats, as US, Indian, UK, Australian and Canadian account numbers (next to a word for them or a bank branch number such as a sort code) and as international bank account numbers (IBAN) (card numbers do not depend on the country). Secrets with no format (code names, client names, people's names, company domains) you add yourself. To see which values get masked, use **Masking preview** in the dashboard.

**Country-specific formats are found in their Korean forms, and only a few US, Indian, UK, Australian and Canadian ones.** If you work with data from other countries, do not count on these being masked:

- **Phone numbers**: Korean domestic numbers (mobile and landline), US and Canadian numbers, and numbers written with a leading `+` and country code. A US or Canadian number is found by its shape with parentheses, hyphens or dots (`(415) 555-…`, `415-555-…`, `415.555.…`); written with spaces only or as bare digits, only next to a word such as `phone`, `tel` or `call`. An Indian mobile number (10 digits, with or without `0` or `91` before it) is found only next to a word such as `mobile`, `phone` or `WhatsApp`. A UK mobile number (11 digits from `071` to `075` or `077` to `079`) is found by its shape when grouped (`07911 …`), and written bare only next to such a word; Ofcom's drama numbers (`07700 900000` to `900999`) are left alone. An Australian mobile number (10 digits from `04`) is found by its shape when grouped 4-3-3 (`0412 …`), and written bare only next to such a word; the 30 mobile numbers ACMA sets aside for TV, film and other creative works are left alone. Other countries' numbers written the domestic way, UK and Australian landlines among them, are missed.
- **Addresses**: only Korean road-name and lot-number addresses that carry the full name of a city, county or district, ending in si, gun or gu (`강남구`, not `강남`). Addresses in other countries, and Korean addresses written in English (`Gangnam-gu`), are missed.
- **ID numbers**: Korean resident and alien registration numbers, driver's license numbers, passport numbers and health insurance card numbers, and US Social Security numbers (SSN), ITINs, passport numbers and Medicare numbers (MBI). An SSN or ITIN is found by its shape when written with hyphens (`123-45-…`); written without them, only next to a word such as `SSN`, `Social Security` or `tax ID`. A US passport number (a letter and 8 digits, or 9 digits) is found only next to `passport`. A Medicare number is found by its shape, in capitals, bare or with the card's dashes (4-3-4). An Aadhaar number is found by its check digit when written 4-4-4 as the card prints it, and written bare only next to a word such as `Aadhaar`; a PAN is found by its shape, in capitals; an Indian passport number (a letter and 7 digits) only next to `passport`; an Indian voter ID number (EPIC: three capitals and 7 digits) only next to a word such as `Voter ID` or `EPIC`. A UK National Insurance number is found by its shape, in capitals, bare or spaced 2-2-2-1 (2 prefix letters HMRC uses, 6 digits and a final `A` to `D`; the `QQ` of HMRC's own example is not such a prefix, so that example is left alone); an NHS number by its check digit next to `NHS`; a UK passport number (9 digits) next to `passport`, as a US one; a driving licence number from Great Britain by its shape (16 capitals holding the surname, date of birth and initials); a UTR (10 digits) next to `UTR` or `taxpayer reference`. An Australian Tax File Number (9 digits) is found by its check digit next to `TFN` or `tax file number`; a Medicare number (10 digits, or 11 with the individual reference number) by its check digit next to `Medicare`; an Individual Healthcare Identifier (16 digits starting `800360`) by its check digit, with no word. A Canadian Social Insurance Number (9 digits) is found by its check digit next to `SIN` or `social insurance number`; a health card number from Ontario or British Columbia (10 digits, with its check digit) or from Quebec (4 capitals and 8 digits holding the birth date) next to a word such as `OHIP`, `PHN`, `RAMQ` or `health card`; a Canadian passport number (a letter, 6 digits and 2 letters, or 2 letters and 6 digits) next to `passport`. US, Indian, Northern Irish, Australian and Canadian driver's license numbers, Australian passport numbers, the health card numbers of other Canadian provinces, and the ID numbers of other countries, are not found.
- **Vehicle plates**: Korean plates only.
- **Bank accounts**: Korean account numbers (most need a nearby word such as `계좌` or `bank account`, or a Korean bank name), US account numbers (8 to 17 digits next to a word such as `account number`, `acct` or `checking account`, or on the line of a routing number written next to a word such as `routing` or `ABA`) and IBANs. A US routing number written next to a word such as `routing` or `ABA` is not masked: it names a bank. In a table, though, a routing number far from that word but close to an account word is taken as an account number, and once taken it is masked from then on, even next to `routing`. An Indian account number (9 to 18 digits) is found next to a word such as `A/c` or `Acc No`, or on the line of an IFSC (an Indian branch code). An Indian UPI ID (`name@handle`) is found by its handle when the handle is one of the payment apps SEBI and NPCI list (`@okicici`, `@ybl`, `@paytm` and others), and with any other handle only next to `UPI` or `VPA`. A UK account number (8 digits) is found on the line of a sort code (`12-34-56`) or next to `sort code`; the sort code names a bank branch and is not masked. An Australian account number (6 to 9 digits) is found next to `BSB`; the BSB names a bank branch and is not masked. A Canadian account number (7 to 12 digits) is found next to `transit` or `institution number`, or right after the transit and institution numbers (`12345-003`); those name a bank branch and are not masked. Other countries' domestic account numbers are missed.
- **Business numbers**: Korean business registration numbers and e-commerce registration numbers, US EINs next to a word such as `EIN`, `tax ID` or `TIN`, Indian GSTINs by their shape and check character, in capitals, and UK VAT numbers by their check digits, with no word after `GB` or `XI` and otherwise next to `VAT`, and Australian Business Numbers by their check digits next to `ABN` or `Australian Business Number` (the register's own example ABN is left alone), and Canadian Business Numbers by their check digit, with no word when a program account follows (`RT0001`) and otherwise next to `BN`, `business number`, `GST` or `HST` (only the 9 digits are masked). Other countries' business numbers, Australian company numbers (ACN) among them, are missed.
- **Passwords written as notes**: notes written in Korean (`비번: …`) are found; in English, a password is found when it sits next to a secret name, such as `password=`, `DB_PASSWORD:`, `**Password:**` or `API Key:`, but not in a sentence such as `the password is …`.
- **People's names**: not found by rules in any language. The AI watch mode model that suggests missed names, addresses and organizations is built for Korean.

These do not depend on the language: emails (except addresses with accented or non-Latin letters, such as `josé@…`), IP and MAC addresses, card numbers, IBANs, service keys, passwords and tokens next to a secret name, private keys, crypto wallets, AWS account IDs, messenger and social media accounts on the platforms listed below, this computer's names, and the words and domains you add.

<details>
<summary><b>Full list of what it finds automatically</b></summary>

| Category | Detail | What |
|---|---|---|
| **Service keys** | Cloud and infrastructure | AWS, Google Cloud (API keys (including Firebase and Google Maps), OAuth, Gemini), Alibaba Cloud, Naver Cloud, DigitalOcean, Cloudflare, Heroku, Fly.io, Vercel, Render, Deno, Supabase, PlanetScale, Neon, Pinecone, Databricks, RunPod, Terraform Cloud, HashiCorp Vault, Pulumi, Tailscale, Doppler, 1Password, OpenShift, Docker Hub, Docker Swarm |
| | Azure | Entra ID, DevOps, OpenAI, AI services, Maps, Communication Services, Storage, Cosmos DB, Service Bus, Event Hubs, Event Grid, Relay, IoT Hub, Redis, Search, Container Registry, API Management, Batch, Machine Learning, Functions, Logic Apps and Power Automate, SAS signatures |
| | AI | Anthropic, OpenAI, Groq, xAI, OpenRouter, Perplexity, Replicate, Hugging Face, LangSmith, Langfuse, NVIDIA, MiniMax, Tavily |
| | Code, CI and packages | GitHub, GitLab, Bitbucket Data Center, Atlassian (Jira, Confluence), Buildkite, CircleCI, npm, PyPI, RubyGems, NuGet, Clojars, JFrog Artifactory, Sourcegraph, Postman, Octopus Deploy, Infracost |
| | Payments and commerce | Stripe, Svix, Square, Shopify, Toss Payments, PortOne, Polar, EasyPost, Shippo, Duffel |
| | Messaging and webhooks | Slack, Discord, Telegram bots, Microsoft Teams webhooks, Twilio, SendGrid, Brevo, Resend, Kakao (REST API and admin keys) |
| | Monitoring and operations | Sentry, Grafana, New Relic, Dynatrace, PostHog, Rootly, Prefect, MaxMind |
| | Work and design | Linear, Notion, Airtable, Figma, ReadMe, Adobe, Mapbox, Facebook Pages |
| | Other formats | age secret keys |
| | Services not on the list | Masked when next to a secret name, as in `API_KEY=` or `client_secret:` (the services above are recognized by the shape of the value even without a key name) |
| **Passwords and auth values** | Values next to a secret name | `.env`, YAML, JSON, XML and code; places where the name and value are split, as in Kubernetes, ECS, CloudFormation, Terraform, Postman and `aws ssm`; password columns in CSV and Markdown tables |
| | Auth headers, URLs and SQL | Auth headers (`Bearer`, `Basic`, `Authorization:`), session cookies, passwords in URLs, `curl -u`, SQL (`CREATE USER … PASSWORD`, `IDENTIFIED BY`), Wi-Fi sharing codes (`WIFI:…;P:…;;`) and `.netrc`, npm `_auth`, the signatures of S3 and Cloud Storage signed URLs |
| | Keys and tokens | Private key blocks (PEM, PGP, SSH2, PuTTY), JWT, Docker registry logins, authenticator app exports (Google Authenticator `otpauth-migration://`) |
| | Secrets you write | Korean password notes (`비번: …`, `비밀번호는 …`), secrets you type into Claude Code's question prompt |
| **Identity** | | Korean resident registration numbers, alien registration numbers, driver's license numbers, passport numbers, health insurance card numbers and vehicle plates; US Social Security numbers (SSN), ITINs, passport numbers and Medicare numbers (MBI); Indian Aadhaar numbers, PANs, voter ID numbers and passport numbers; UK National Insurance numbers, NHS numbers, driving licence numbers, Unique Taxpayer References (UTR) and passport numbers; Australian Tax File Numbers (TFN), Medicare numbers and Individual Healthcare Identifiers (IHI); Canadian Social Insurance Numbers (SIN), health card numbers and passport numbers |
| **Contact** | Phone numbers | Korean mobile and landline numbers, foreign numbers written with `+country code`, US and Canadian numbers (`(415) 555-…`, `415-555-…`), Indian mobile numbers (next to a word such as `mobile`), UK mobile numbers (`07911 …`), Australian mobile numbers (`0412 …`), numbers in WhatsApp chat links |
| | Email | Email addresses (including the `[at]` and `[.]` workaround spellings) |
| | Addresses | Korean road-name and lot-number addresses with the full name of a city, county or district (`강남구`), and the building, floor and unit after them |
| **Finance and business** | | Card numbers, bank account numbers (Korean, US, Indian, UK, Australian, Canadian, IBAN), Indian UPI IDs, Korean business registration numbers, Korean e-commerce registration numbers, US EINs, Indian GSTINs, UK VAT numbers, Australian Business Numbers (ABN), Canadian Business Numbers (BN) |
| **Crypto** | Wallet addresses | Bitcoin, Bitcoin Cash, Ethereum and EVM chains, TRON, Litecoin, Dogecoin, XRP, Cardano, Tezos, Monero, Algorand, Stellar, TON, Polkadot, Kusama and common Substrate addresses, extended public keys (xpub) |
| | Cosmos addresses | Cosmos Hub, Akash, Axelar, Band, Celestia, Crypto.org, dYdX, Dymension, Evmos, Initia, Injective, Juno, Kava, Kujira, Neutron, Noble, Osmosis, Persistence, Regen, Secret, Sei, Stargaze, Stride, Terra, THORChain |
| | Private keys | WIF (Bitcoin, Litecoin, Dogecoin), BIP32 extended private keys, BIP38, Nostr `nsec`, Cardano, XRP seeds, Tezos, Stellar seeds |
| | Seed phrases | BIP39 English, 12 to 24 words; Algorand, 25 words |
| **Cloud accounts** | | AWS account IDs |
| **Network** | | IPv4 and IPv6 addresses (private and public told apart), MAC addresses |
| **Messengers and social media** | Accounts | Telegram, KakaoTalk open profiles, LINE, Facebook Messenger, Discord, X (Twitter), Instagram, Threads, Facebook, TikTok, YouTube, LinkedIn, Naver Blog, Bluesky |
| | Post and video links | YouTube, X, Instagram, Threads, TikTok, Facebook, LinkedIn, Bluesky, Naver Blog |
| | Invite and channel links | Invite links (Telegram, KakaoTalk open chat, LINE, Discord, WhatsApp), Telegram private channels |
| | Short links | `naver.me`, `me2.do`, `kko.to` |
| **This computer** | | User name (home folder path), PC name, the name in git (`user.name`) |
| **You add** | | Code names and client names as **Words to mask**, company domains as **Domains to mask** |

A value masked once is masked from then on, even when it shows up alone without context (it may miss one that comes back in a different shape, such as wrapped in an encoding it does not support). Values written with URL encoding, escapes or HTML entities, and values mixed with terminal color codes, are decoded and found. How each type is found is in [detection rules (Korean)](docs/detection.md#탐지하는-것), and what it does not catch is in [what it does not catch (Korean)](docs/detection.md#잡지-않는-것).

</details>

## Known limits

What TrustButMask guarantees is only this: in the requests Claude Code sends to Anthropic through it (`POST /v1/messages` and `count_tokens`, with `ANTHROPIC_BASE_URL` pointing to TrustButMask), no value it knows (detected, added by you, or seen once) is left, except the values you exempt. It checks this just before sending (the final check) and blocks the request if one is left. When it fails, it fails closed: a masking error, a failure to save the vault file, or running out of time to find every value blocks the request, and a restore error ends the reply with an error. Everything else is outside the guarantee:

- **Your own exceptions**: values in **Masking exceptions** and types turned off in **Types to protect** go out as real values.
- **Country-specific formats**: only Korean forms, for the US only Social Security numbers, ITINs, EINs, passport numbers, Medicare numbers, bank account numbers and phone numbers, for India only Aadhaar numbers, PANs, GSTINs, voter ID numbers, UPI IDs, passport numbers, bank account numbers and mobile numbers, and for the UK only National Insurance numbers, NHS numbers, VAT numbers, driving licence numbers, Unique Taxpayer References (UTR), passport numbers, bank account numbers and mobile numbers, and for Australia only Tax File Numbers, Australian Business Numbers, Medicare numbers, Individual Healthcare Identifiers, bank account numbers and mobile numbers, and for Canada only Social Insurance Numbers, Business Numbers, Ontario, British Columbia and Quebec health card numbers, passport numbers and bank account numbers, are found for phone numbers written without `+`, addresses, ID numbers, vehicle plates, domestic bank accounts and business numbers (phone numbers with `+` and IBANs are found from any country; see [What it masks](#what-it-masks)). A US address goes out as is, and so does a US bank account number with no word such as `account number` or `acct` next to it (`account` alone is not enough) or one split by spaces, with a one-digit group (such as a check digit after a hyphen), or hyphenated with only a word such as `routing` next to it, a US passport number with no word such as `passport` next to it (or one split by a space or hyphen), or an EIN with no word such as `EIN` or `tax ID` next to it (or one split by a space or dot, even with such a word), or a Medicare number in lower case or split by spaces or dots (even once masked in another spelling), or an SSN, ITIN or phone number written with spaces only or as bare digits (or an SSN or ITIN written with dots) with no word such as `SSN` or `phone` next to it. An Indian mobile, passport, voter ID or bank account number with no word next to it goes out as is, and so does a UPI ID with a handle not on the list and no word such as `UPI` next to it, and so does an Aadhaar number written bare with no word such as `Aadhaar` next to it, or a PAN, GSTIN or voter ID number in lower case, or a voter ID number in an older state format with slashes. Nearby words are English only: an Indian number or UPI ID next to only a Hindi or other Indian-language word counts as one with no word next to it. A UK NHS number with no word such as `NHS` next to it goes out as is, and so do a UK mobile number written bare with no phone word next to it, a UK landline written without `+44`, a UK account number with neither a sort code nor `sort code` near it, on another line from the sort code, or right after a sort code written without its hyphens (`sort code 123456 …`), a VAT number written as digits only with no word such as `VAT` next to it (or a 12-digit branch number without `GB` or `XI`, even next to such a word), a UTR with no word such as `UTR` next to it (or a 13-digit one), a driving licence number split by spaces or in lower case, a Northern Irish driving licence number, and a National Insurance number in lower case. An Australian TFN, ABN or Medicare number with no word such as `TFN`, `ABN` or `Medicare` next to it goes out as is, and so do an Australian mobile number written bare with no phone word next to it, an Australian landline written without `+61`, and an Australian account number with no `BSB` near it, on another line from the BSB, or right after a BSB written without its hyphen (`BSB 123456 …`). A Canadian SIN or health card number with no word such as `SIN`, `OHIP` or `health card` next to it goes out as is, and so do a Canadian Business Number written alone with no word such as `BN` or `GST` next to it, a SIN next to only the lower-case word `sin`, a number split into other groups (a passport number with a space in it, or a Business Number written as `12302 6635 RC 0001`), a Quebec health card number in lower case, a number next to only a French word (`NAS`, `passeport`, `assurance maladie`), the health card numbers of other provinces, and a Canadian account number with neither the transit and institution numbers nor `transit` or `institution number` near it, or on another line from them.
- **Secrets with no format**: people's names and code names are masked only once you add them as words to mask. With [AI watch mode (Korean)](docs/configuration.md#ai-관찰-모드-shadowmode) on, you can at least learn afterwards that an unadded Korean name (3 to 4 syllables) or organization name went out.
- **Values seen for the first time**: a password that first shows up without context can go out as is once. Import from files reduces this.
- **Changed values**: values URL-encoded five or more times, unsupported encodings and layers such as base64 wrapped in base64 again, and split values are mostly not caught. Base64 and hex are found only when they decode to text.
- **Images and PDFs**: it cannot replace only the text inside them. It reads the text and QR codes and leaves out files where a value to mask shows (or, if you set it to, redacts those spots in images), but values that text recognition or QR reading misses go out with the file (in images it finds about 80%, and about 70% of passwords and keys). Some metadata stays, and by default a file whose metadata cannot be cleaned goes out as it is.
- **What happens on this computer**: it protects only the requests going to Anthropic. Restoring values into tools is a guard against mistakes, not a prompt-injection boundary: it cannot stop a Claude tricked by prompt injection from sending values out from this computer (running a script, reading files on disk directly). Stop that with Claude Code's permission settings and sandbox ([security boundary (Korean)](docs/how-it-works.md#보안-경계)).
- **Malware running as the same OS user**: such a program can take the key from the key store, open the vault file, and read the dashboard token. The vault file, key and dashboard are protected against other OS users on the same PC and against web pages.
- **What Anthropic keeps**: masked values go out as placeholders, but code and document contents and values it could not mask go out as they are, and are kept according to your account's terms and settings.
- **Conversation history on this computer**: Claude Code keeps conversations in plain text with real values (see "Where data is kept" above).
- **Traffic that skips the proxy**: `/feedback`, Remote Control, claude.ai connectors and the like are turned off with the install option `--harden`. Setups that go through a cloud provider such as Bedrock, Vertex AI or Foundry skip the proxy for every request. Requests also skip it when `~/.claude/settings.json` holds a value Claude Code rejects, so the whole file is not applied; when the shell or `env` in settings.json has a proxy environment variable such as `HTTPS_PROXY` and `NO_PROXY` does not exclude `127.0.0.1`; and when a cloned repository's `.claude/settings.json` changes this address or the proxy environment variables. The Code tab of the Claude desktop app goes through the proxy only when connected through a Gateway in the app (it does not follow an address pinned by managed settings).

The full list is in [how it works (Korean)](docs/how-it-works.md#알려진-한계).

## Frequently asked questions

<details>
<summary><b>Doesn't sending masked text make Claude's answers worse?</b></summary>

The same value always turns into the same placeholder, and a note saying "use placeholders as is, like the original values" is added to the end of the system prompt. So Claude follows where a value comes from and where it is used as it edits code and writes commands. Work that needs to read the value itself (telling whether a password is right, or which account a key belongs to) is not possible.

</details>

<details>
<summary><b>Does it find values with an AI model?</b></summary>

Not for masking. Values to mask are found with rules and dictionaries, so the same text always yields the same values. Models often mistake ordinary words for names, so they are not accurate enough to mask with directly ([measurements (Korean)](docs/pii-models.md)).

The only place a model is used to find values is **AI watch mode** (off by default) (the text recognition model of the OCR check only reads text; finding values in that text is done by rules and dictionaries). After a request is sent, a model running on this computer reads the text that was sent and shows **Possible missed values** in the dashboard, and only the values you pick are masked from the next request on. Names, addresses and organizations are found by [veil-pii-ko-small-3](https://huggingface.co/kakao1513/veil-pii-ko-small-3), a Korean model, and secrets and internal numbers by [Horizon pii-redactor-small](https://huggingface.co/Horizon-Labs/pii-redactor-small) (both Apache-2.0). Their sources and sizes are in [models used (Korean)](docs/model-shadow.md#쓰는-모델), and how to turn it on in [configuration (Korean)](docs/configuration.md#ai-관찰-모드-shadowmode).

</details>

<details>
<summary><b>Doesn't it slow things down or cost more?</b></summary>

Masking and restoring happen only on this computer, with no calls to anywhere else. Each request gets a fixed note at the end of the system prompt, adding a few hundred input tokens, but it is the same text every time, so it goes into the prompt cache. The same content is masked the same way every turn, so the cache keeps working; only right after you restart TrustButMask, save settings or forget values can the cache break, from the point where masking changed in between. With the OCR inspector installed, sending images and PDFs takes extra time to read the text in each file.

</details>

<details>
<summary><b>Don't placeholders end up in files Claude writes or commands it runs?</b></summary>

Tools that finish on this computer, such as writing and editing files, get the original values back. Commands and file reads do not get passwords and keys back. Commands that connect outside get only the host (a company domain or IP) back, and only when they connect only to masked hosts; other outside senders (`gh`, `aws`, `git push` and so on), web tools and MCP tools get nothing back. The hook stops tool runs that hold placeholders that could not be restored. The range is in [restore policy (Korean)](docs/how-it-works.md#복원-정책).

</details>

<details>
<summary><b>What if an ordinary value gets masked and gets in the way?</b></summary>

Put that value into **Masking exceptions** in the dashboard and it is released right away ([When values are masked by mistake](docs/en/guide.md#when-values-are-masked-by-mistake)). If the rule itself looks like it needs fixing, report it with the **False positive** issue form. You do not need to know the code.

</details>

<details>
<summary><b>How do I update?</b></summary>

Run `trustbutmask update`. It shows the new version and what to do for each version (the to-do items in the [CHANGELOG (Korean)](CHANGELOG.md), in English where a version has them, otherwise in Korean), then runs the install script again on the downloaded code with the options and environment variables you installed with. If you installed with 0.8.0 or earlier and have no `trustbutmask` command, do it yourself this one time (run `git pull`, then run the install script again with the options and environment variables you installed with, and the command is created). When it stops and how to do it by hand are in [Updating](docs/en/guide.md#updating).

</details>

## Documentation

| Document | What it covers |
|---|---|
| [User guide](docs/en/guide.md) | What to do after installing, and when something is blocked |
| [Configuration (Korean)](docs/configuration.md) | Config keys, team shared settings, Import from files, environment variables |
| [Detection rules (Korean)](docs/detection.md) | What it finds and how |
| [Operations (Korean)](docs/operations.md) | Restarting and stopping, disconnecting the proxy for a while, updating, hooks, the dashboard, forgetting values, deleting the vault file |
| [How it works (Korean)](docs/how-it-works.md) | Processing flow, restore policy, known limits |
| [Security review summary (Korean)](docs/security-review.md) | What it guarantees and what it cannot do, where data is kept, attack surface |
| [Leak measurement results (Korean)](docs/benchmark.md) | Leak checks, and detection rates, false positives and misses measured with outside data |
| [Measurement (Korean)](docs/measurement.md) | How the leak checks (`verify`, `leak-test`) are run and judged |

The user guide covers the parts of operations and configuration you need most. The full list, including developer docs (structure, choice of text recognition engine, evaluation of name and address detection models), is in [docs/ (Korean)](docs/README.md). The Korean README is [README.ko.md](README.ko.md).

## Development and contributing

Issues and PRs are welcome. There are no packages to install and no build step, so with Node 24.12 or later (for 25, 25.4 or later) the tests run right after cloning. Type checking runs with a type checker you download separately ([CONTRIBUTING (Korean)](CONTRIBUTING.md#pr-전-확인)).

```sh
git clone https://github.com/openissuecloser/trustbutmask.git && cd trustbutmask
npm test
```

- **If an ordinary value is masked by mistake**: report it with the **False positive** issue form. You do not need to know the code.
- **If a value that should be masked goes out as is**: report it privately as [SECURITY.md](SECURITY.md#english) describes, not in a public issue.
- **If you change code**: [CONTRIBUTING.md (Korean)](CONTRIBUTING.md) has the rules for changing detection rules and the checks to run before a PR.

## License

[MIT](LICENSE)
