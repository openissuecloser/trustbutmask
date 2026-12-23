# User guide

<!-- en-docs sources: a check fails when one of these source sections changes (npm run en-docs; * is the file's outline).
docs/guide.md * = 0261b01c0b49
docs/guide.md # 사용 설명서 = fc3bb1115bde
docs/guide.md ## 작동하는지 확인하기 = e921a78b33b6
docs/guide.md ## 회사 기밀 넣기 = 149794a771e0
docs/guide.md ## 비밀 파일에서 비밀번호 가져오기 = a9d4f81af09a
docs/guide.md ## 노출된 비밀이 뜰 때 = b347d63f0c06
docs/guide.md ## 이미지·PDF 보내기 = 36d5400911f5
docs/guide.md ## Claude 데스크톱 앱 Cowork에서 쓰기 = a38ce7c5f03a
docs/guide.md ## 잘못 마스킹될 때 = aef5b2a4ea18
docs/guide.md ## 막혔을 때 = 65f93fcb1fd0
docs/guide.md ### 요청이 실패할 때 = 5739874f3124
docs/guide.md ### 도구 실행이 막힐 때 = 992e36d82f50
docs/guide.md ### 이미지·PDF 때문에 차단될 때 = e55f5faa6976
docs/guide.md ### 대시보드가 안 보일 때 = c235a0d5cd76
docs/guide.md ### TrustButMask 버그로 보일 때 = 37dd530c4388
docs/guide.md ### 그 밖에 = c06455ab3bf8
docs/guide.md ## 문제 알리기 = 6f38e030d141
docs/operations.md ## TrustButMask 다시 시작·멈추기 = c0f57fc9a140
docs/operations.md ## 프록시 연결 잠깐 끊기 = fa805f2b5502
docs/operations.md ## 업데이트 = ed55aa52820a
docs/operations.md ## 화면 언어 = 7400a5185660
docs/operations.md ## 세션 시작 상태 훅 = 8b2b70d91ce6
docs/operations.md ### 키 보관 위치 = a57dc60e3c9a
docs/operations.md ## 값 기억 파일과 키 지우기 = 3af682503066
docs/operations.md ## 로컬 대화 기록 정리 = 8280615edb96
docs/operations.md ### 제거와 옵션 = 5e636efda69d
docs/configuration.md ## 설정 파일 = 99dc3df58a21
docs/configuration.md ### 이미지·PDF = 6997c403107e
docs/configuration.md ### `port` = c4be0d85799d
docs/configuration.md ### `requireRequestToken` = 1f674619eaa4
-->

This guide covers what you do most often after installing, in order. For installing, see the [README](../../README.md). The full list of config keys is in [configuration (Korean)](../configuration.md), what TrustButMask finds automatically is in [detection rules (Korean)](../detection.md), and details of the service and the dashboard are in [operations (Korean)](../operations.md). The parts of those docs that you need most are in this guide too, near the end: restarting, disconnecting the proxy for a while, updating, the screen language, the session start line, where the key is kept, the config file, deleting the vault file, conversation history and uninstalling.

Open the dashboard from a terminal with `trustbutmask dashboard --open`. If the `trustbutmask` command is missing (the **Command** line of the install output was a warning), run `npm run dashboard -- --open` in the TrustButMask folder (the folder you cloned when installing). Where a browser does not open by itself, as in WSL, paste the printed address into a browser. Every screen named below is part of the dashboard, which has the **Overview**, **Stats**, **Settings** and **Manage** tabs.

## Checking that it works

- After installing, restart any Claude Code sessions that were open. Only then do they go through the proxy.
- When you start a Claude Code session, it shows `🟢 TrustButMask: Protected. Masking personal data and secrets before sending (127.0.0.1:9608)`. If you see a line starting with `🟡` (TrustButMask is off, so requests fail), `🔴` (requests may go out without protection) or `⚪` (you disconnected the proxy), look up what it means in [Status at session start](#status-at-session-start). The VS Code extension does not show this line (as of v2.1.332), so check with the dashboard as below. If no line shows in the terminal, the hooks are off or could not run ([when hooks are off (Korean)](../operations.md#자리표시자-잔존-검사-훅)). It may also be that settings.json was not applied at all, and then requests do not go through the proxy either, so use `/status` to see whether a settings file was not applied ([Status at session start](#status-at-session-start)).
- If the status at the top of the dashboard is **Protected**, TrustButMask is running and the settings files of the installed profiles point to it. If it is **Not protected · no profiles** or **Some profiles not protected**, the settings file of some profile does not point to TrustButMask, so read the warning in the **Overview** tab. If it is **TrustButMask not responding**, check the log as described in [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask).
- Put a sentence holding a phone number into **Masking preview** in the **Settings** tab. Phone numbers are found in Korean and US formats, and in other formats only with a leading `+` and country code, so write the number that way (written without `+1`, US numbers from 555-0100 to 555-0199 are reserved for examples and are not masked). If the number turns into a placeholder shaped like `⟦…⟧`, it works. Emails at example domains such as `example.com` are deliberately not masked, so do not use them to check.

## Adding company secrets

Values such as passwords and keys, Korean resident registration numbers, US Social Security numbers, driver's license, passport, health insurance and bank account numbers, phone numbers, emails, card numbers and IPs are found automatically ([detection rules (Korean)](../detection.md)). Secrets with no fixed format you have to add yourself.

- In the **Settings** tab, put code names, client names and people's names in **Words to mask**, and company domains in **Domains to mask**. They are saved and applied as soon as you add them.
- After adding, check with a sentence holding that word in **Masking preview**.
- A word that is too short or too common masks ordinary sentences too. For an ID that only has a fixed format, such as a member number, turn on **Regex** in the Words to mask field and enter a pattern (for the syntax, see `dictionary` in [configuration (Korean)](../configuration.md#dictionary)).
- For a masked domain, `ssh` and `curl` commands that connect only to that domain get the original address back. So Claude can still work on your servers with the domain masked.
- If the whole team must use the same list, keep it in one shared file and have each person load it with `include` ([team shared settings (Korean)](../configuration.md#팀-공용-설정-include)).

## Importing passwords from secret files

A password is recognized only when a name comes before it, as in `DB_PASSWORD=`. When the same value first appears without a name (in a log, a note and so on), it goes out as is once.

- In **Import from files** in the **Settings** tab, turn on **Project secret files**. For each project you worked on with Claude Code, TrustButMask then reads secret files such as `.env` and remembers the secret values in them. The file contents are not sent anywhere.
- For well-known credential files such as `~/.aws/credentials`, `~/.npmrc` and `~/.netrc`, turn on **Credential files** in the same place. Only the secret fields are read, according to each file's format.
- What you turn on is read when TrustButMask starts and when settings are saved. To pick up a new project right away, click **Import now**.
- For secret files in other places, list them under `learn` in the config file ([Import from files (Korean)](../configuration.md#파일에서-가져오기-learn)).
- If Claude has no need to read secret files, you can also stop it from reading them at all with Claude Code's permission settings ([Blocking reads of secret files (Korean)](../configuration.md#비밀-파일-읽기-막기)).

## When exposed secrets show up

The **Exposed secrets** warning in the **Overview** tab means that a password or key, not found as a secret when it first went out and remembered later, has already gone out to Anthropic. A value you clicked **Mask** on among the password and key candidates of AI watch mode is listed too, and so is a password or key that showed in an image or PDF sent without being left out. A remembered value is now masked wherever it newly shows up, and for a value found only in an image or PDF, that file is now left out. But a value noticed while text sent before was being sent again stays in that text, which is sent again as it was to keep the prompt cache, so it can go out again until the record of what was sent starts over, such as when you restart TrustButMask or save settings. What already went out cannot be taken back. The session start line in the terminal gives the count too.

1. Turn on **Show real values** to see the whole values in the warning. Under **Masked values** in the **Stats** tab, the rows marked `Exposed` come first among passwords and keys; open one to see the folders and sessions the value showed up in and why it was masked. These are a record of where it was masked later, not of when it first went out, but they are a clue to which project the value belongs to. A value that has not shown up again since you reset the records has no such row. For one marked `Image or PDF`, click **See in Excluded files** in the warning to see the record of the file (**See in Redacted images** if the file is listed under **Redacted images**).
2. If the value is clearly not a secret, such as a hash or a build number, click **Don't mask** on its row. If there is no row, add the value to **Masking exceptions** in the **Settings** tab. From the next request on it goes out as the real value. Skip step 3 for a value that is not a secret.
3. If it is a real password or key, replace or revoke it at the service that issued it, and put the new value in the `.env` or other files that used it.
4. Once all that is left has been replaced or is not a secret, click **Reset list** in the warning. It only empties the list; the remembered values are still masked. Clicking it does not make a key that already went out safe.

- The list shows only some of what went out. Apart from values masked from AI watch mode, a value that went out is noticed only when its string is sent again in a later request, so a value remembered after the conversation changed, for example, is not listed even though it went out. The other way round, one key can show as several rows, such as in an encoded form ([what goes out once (Korean)](../how-it-works.md#한-번은-나가는-것)).
- The screen is described in detail in [operations (Korean)](../operations.md#화면-구성).

## Sending images and PDFs

The text inside an image cannot be replaced before sending. So TrustButMask reads the text and QR codes in screenshots and PDFs, and if a value to mask shows (a password, a Korean resident registration number, an email, the key in a two-factor authentication QR code and so on), it leaves out only that file and sends the rest. If none shows, it sends the file.

- **Setup:** To read the text, install the OCR inspector with `trustbutmask inspector-setup` (it needs Python 3.11 or later, or uv; on Linux also bubblewrap (`bwrap`); the first run downloads the OCR models). The OCR inspector runs in a sandbox that shuts off the network, writing and the home folder, and the last setup step starts it once in that sandbox to check. A running TrustButMask does not need a restart: it reads the next file it gets. Until you install it, every image and PDF is left out, and a notice shows below the session start line and as a warning in the dashboard's **Overview** tab.
- **When a file is left out:** In its place, the model gets a note that it was left out, and Claude tells you that an image showed a value to mask, so it did not receive it. The conversation goes on as is, so there is no need to rewind. If needed, send a new capture in which the value does not show, or write the text out and send that.
- TrustButMask cannot replace only the values inside a file, and text recognition is not perfect, so some values are missed (it finds about 80% in images).
- To block the request instead of leaving out the file, change `inspectBinary` in the config file to `"block"` ([Images and PDFs](#images-and-pdfs)).
- To send images with only the spots holding values redacted in black instead of leaving them out, choose **Send the request with values in images redacted** under **Images & PDFs** in the dashboard's **Settings** tab (no restart needed; in the config file, set `inspectBinary` to `"redact"`). The model gets a note that the image was redacted. Values that text recognition misses are not redacted and go out, and PDFs and images where a value's place is not known are still left out ([Images and PDFs](#images-and-pdfs)). What was redacted shows for each redacted value under **Redacted images** in the **Stats** tab, and with **Show real values** on you can open the original and the image that was sent side by side to compare them.
- Until the OCR inspector is installed, you cannot choose a sending option under **Images & PDFs** in the **Settings** tab, and setup instructions show below it.
- To never send images or PDFs, choose **Don't send the request** under **Images & PDFs** in the **Settings** tab. While an image stays in the conversation, the next requests are blocked too, so go back to before you attached it with `/rewind`, or start over with `/clear`.
- Before sending, metadata that does not show on screen is removed: where a photo was taken (GPS), the device, the author, dates, the editing program, descriptions, preview images, and earlier versions of a PDF. PNG, JPEG, GIF, WebP and PDF files are cleaned.
- Files that cannot be cleaned are sent as they are: encrypted PDFs, PDFs whose metadata is inside a compressed object, files of an unknown format or with a broken structure, and so on. To block the request instead, change `binaryCleanFail` in the config file to `"block"`.
- Files left out by the OCR check, or whose whole request was blocked, can be viewed again under **Excluded files** in the **Stats** tab with **Show real values** on, as long as TrustButMask keeps running. For redacted images, the original and the image that was sent can be viewed under **Redacted images** for the same time. They are cleared when it restarts or when you reset the records. Other files that were sent are not kept.

## Using Cowork in the Claude desktop app

Cowork in the Claude desktop app (macOS) can also go through TrustButMask. Cowork is Claude Code that the app starts on this computer, so once you point the app's requests at TrustButMask, they are masked and restored just as with Claude Code. Once connected this way, the app's Code tab also goes through TrustButMask and is masked (if you remove the connection setting, neither Cowork nor the Code tab goes through it). The Code tab reads this computer's `~/.claude` settings like Claude Code in a terminal, so the hooks added at install apply to it as they are; the plugin in step 3 below is for Cowork. However, in Code tab sessions opened without the Gateway connection, the session start status line from the hook did not show on screen (app 18.57950, [Status at session start](#status-at-session-start)). Install TrustButMask first.

1. **Get a token:** Run `claude setup-token` in a terminal to get a subscription token. Do not paste the token anywhere else.
2. **Change the app's connection:** Turn on developer mode from the menu bar with **Help → Troubleshooting → Enable Developer Mode…**. Then in **Developer → Configure Third-Party Inference…**, choose a gateway as the inference provider, fill in the fields as below and click **Apply**. The app restarts.
   - **Gateway base URL:** `http://127.0.0.1:9608` (the address shown in the install output; do not add `https` or a trailing `/`)
   - **Credential type:** **Static API key**; **Gateway API key:** the token from step 1
   - **Model list:** Enter the models you will use. Always include `claude-haiku-4-5`, even if you do not use it directly, but no other Haiku. For example: `claude-haiku-4-5`, `claude-sonnet-5-5`, `claude-opus-5-5`. The model picker shows only the models entered here. If you use Auto mode, also add `claude-sonnet-5` (a different ID from `claude-sonnet-5-5`), which its safety check calls (whether this check works with a subscription token has not been confirmed).
   - Why: The app sends its connection test request to the Haiku in the list if there is one, otherwise to Sonnet, then Opus (when there are several of the same family, the one with the shortest ID). If the list is empty, it sends to the Haiku among the models it fetched from Anthropic (now `claude-haiku-5-5`). When this request, which does not carry the Claude Code marking, is sent with a subscription token, Anthropic rejects it (429) when it is for `claude-haiku-5-5` and accepts it when it is for `claude-haiku-4-5` (confirmed in 2026-12 with app 18.57950; there are public reports that `claude-sonnet-5-5` is rejected too, so do not leave Haiku out). So if you leave the list empty, a warning that the gateway returned an error (`Gateway returned HTTP 429`, `probedModel: claude-haiku-5-5`) shows every time you start the app.
   - If Anthropic starts blocking `claude-haiku-4-5` too, the connection test fails and the same warning shows again. Even so, if you apply the settings as they are and close the warning, Cowork requests keep working.
   - **Custom inference headers:** Add one header, with the name `x-trustbutmask-auth` and the request token as its value. Copy the token with `tr -d '\n' < ~/.local/state/trustbutmask/request.token | pbcopy` and paste it (without the trailing newline). If you installed with `TRUSTBUTMASK_VAULT_FILE` set, use the `request.token` next to that file. Without this header, TrustButMask blocks Cowork's requests ([`requireRequestToken`](#requirerequesttoken)). The app saves this value as is in its settings file, but the request token is of use only to TrustButMask on this computer.
3. **Upload the plugin:** Running `trustbutmask cowork-plugin` creates `~/Downloads/trustbutmask-cowork.zip`. In the app, go to the profile menu at the bottom left → **Settings** → **Plugins** in the sidebar → **Add** → **Upload plugin**, then pick this file and upload it. At the warning that it can run code on your computer, click **Continue**; when you upload it again and are asked whether to replace the existing plugin, click **Replace**. The plugin is the hook that stops tool runs whose input holds placeholders that were not restored, so be sure to upload it. If you move the TrustButMask folder or change Node, every tool run is stopped, so create the file again and upload it.
4. **Check:** In a new Cowork session, send a sentence holding an email, and see whether the masked values went up in the dashboard's **Stats** tab.

- The app's on-screen messages, artifacts and file cards show the original values. Workspace shell commands are restored like Claude Code's Bash, and web fetches are not restored ([restore policy (Korean)](../how-it-works.md#복원-정책)). The app draws artifacts itself, so if a page calls an outside address, the values in the page go out with it.
- If you installed with `TRUSTBUTMASK_VAULT_FILE` set, run the command in step 3 with the same environment variable. The hook looks for the dashboard token next to that file.
- While the connection is changed, the app features and cloud sessions you used with your claude.ai login are not available. Session titles are also requests the app sends directly to the Haiku in the list, like the connection test, so they appear when the model list is set as in step 2. Cowork has no session start status line ([known limits (Korean)](../how-it-works.md#알려진-한계)).
- To undo it, remove the Gateway in the settings from step 2 and go back to logging in to Anthropic.

**Windows app (experimental, not yet checked on a real device):** Install TrustButMask in WSL and connect the Windows app to it ([Windows support (Korean)](../windows.md)). The steps are the same as above; only the differences are listed here.

- Run the commands in steps 1 and 3 in a WSL terminal. The gateway base URL in step 2 is also `http://127.0.0.1:9608` (WSL2 makes servers inside WSL available as `localhost` on Windows). Copy the request token with `tr -d '\n' < ~/.local/state/trustbutmask/request.token | clip.exe`.
- `trustbutmask cowork-plugin` in step 3 creates the zip in the Windows Downloads folder. This plugin's hook calls TrustButMask in that WSL distribution through `wsl.exe`, so if you delete or rename the distribution, create the file again and upload it.
- WSL shuts down a little after all its terminals are closed, and then the app's requests fail (they are not sent without protection). So when you install in WSL, the install adds an entry to the Windows startup apps (`TrustButMask (<distribution>)`) that keeps WSL awake when you log in to Windows, and starts it once right away. If you also run `loginctl enable-linger`, as the install output recommends, TrustButMask starts along with WSL. If the **Service** line of the install output says the entry could not be added, keep a WSL terminal open while you use the app. Uninstalling removes the entry too.

## When values are masked by mistake

When a value that did not need masking gets masked (a false positive), it is hard to notice right away, because the reply comes back with the original value. It usually shows when Claude says it cannot know the value and so cannot calculate or compare, when a placeholder (`⟦…⟧`) is left in a reply, or when a command holding an ordinary value is stopped with `Blocked by TrustButMask`. To see which values were caught, expand **Masked values** in the **Stats** tab. At first only a few characters of each value show; turn on **Show real values** to see whole values. When you open a value's row, some values show why they were masked (such as `Masked because the card number check digit is valid.`). Whatever the reason, it may be a real value ([operations (Korean)](../operations.md#화면-구성)). To see which part of which sentence is caught, put that sentence into **Masking preview**.

Once you find it, act on the cause.

- **To stop masking that value from now on:** Do one of the two. Either way, values already remembered are forgotten when the setting is saved, and Import from files does not import them again.
  1. Turn on **Show real values**, and in **Masked values** click **Don't mask** next to the value. If the value was found by Words to mask or Domains to mask, that entry is removed from the **Settings** tab. If it is a host made of a domain to mask with a subdomain added, only that host goes into **Masking exceptions**, and the domain part stays masked.
  2. Add it to **Masking exceptions** in the **Settings** tab.
- **If a word to mask is too broad:** Remove that word in the **Settings** tab. Values the remaining settings no longer find are forgotten along with it. A regex word that looks at the text around the value cannot recognize the remembered value, so it may fail to forget it; in that case, click **Don't mask** for the value in **Masked values**.
- **If it is not a false positive but work where Claude must read the values of one type directly** (work with too many values to remove one by one, such as checking a list of passwords): turn that type off in **Types to protect** in the **Settings** tab. Values of that type go out as real values, so turn it back on when the work is done ([configuration (Korean)](../configuration.md#보호할-유형-skipkinds)).
- Forgetting breaks the prompt cache for the next request.
- Details are in [operations (Korean)](../operations.md#값-잊기).

## If something is blocked

When TrustButMask blocks a request, Claude Code shows an error starting with `[TrustButMask]`. When it stops a tool run, Claude's reply shows `Blocked by TrustButMask`. Blocked requests and the reasons are also listed under **Blocked & errors** in the dashboard's **Stats** tab. Find the error text below.

### When requests fail

- **Claude Code only reports that it cannot connect to the API (at session start, `🟡 TrustButMask: not responding`):** TrustButMask is off or is failing to start. It fails rather than send requests without protection. Find the cause in the log ([Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask)) and restart it. If you use it without the service, start it with `npm start`. If the `TrustButMask started: http://127.0.0.1:<port>` line in the log and the port in this line's parentheses differ, TrustButMask and Claude Code disagree on the port (the install script was not run again after an update changed the default port, or you changed `port` in the config). Run the install script again. If TrustButMask answers on the default port (9608), a line below this one says so.
- **At session start, `🔴 TrustButMask: The installed folder (…) is gone` or `🔴 TrustButMask: The Node set at install (…) is gone`:** You moved or deleted the installed folder, or deleted the Node used at install (for example, removed that version with nvm). The hooks that use that folder or Node do not run, so the check for leftover placeholders is skipped too. If the background service also used that folder or Node, TrustButMask is off or cannot start the next time (reboot, login), and requests fail. If you moved the folder, run the install script again in the new folder; if you deleted Node, install Node, then run the install script again in that folder. The options and environment variables you installed with are in `~/.local/state/trustbutmask/installed-run*.json`. If you deleted the folder, clone it again and run the install script again in the cloned folder, or, if you no longer use TrustButMask, uninstall from that folder with `node scripts/install.mjs uninstall` (removing only the address from settings.json leaves the hooks and the background service behind). The commands shown in the line carry that profile's environment variables, such as `CLAUDE_CONFIG_DIR`, so use them as they are.
- **`[TrustButMask] Blocked the request because it has no request token (x-trustbutmask-auth header)`:** TrustButMask blocks requests without the request token ([`requireRequestToken`](#requirerequesttoken)). If you installed before request tokens were used and have updated only with `git pull`, settings.json has no token line. Running the install script again with the options you installed with (updating with `trustbutmask update` does this for you) adds it, and the token goes with the next request. On a PC where managed settings pin the address, if you disconnected the proxy, the token line was removed from settings.json when you disconnected, so requests go to the managed address without the token; reconnect (`trustbutmask connect`). For Cowork, put the header in the [app's connection settings](#using-cowork-in-the-claude-desktop-app). If you use `npm start` without installing, open Claude Code with the command shown in the start line of the TrustButMask log. If you installed with `--no-settings` and set the address yourself, add a line `x-trustbutmask-auth: <contents of request.token>` to `ANTHROPIC_CUSTOM_HEADERS` there. However, if `env` in your user settings.json has `ANTHROPIC_CUSTOM_HEADERS`, that value replaces the shell's, so add the line in settings.json. If the repository's `.claude/settings.json` or the managed settings have `ANTHROPIC_CUSTOM_HEADERS`, that value replaces the one in your user settings.json and the token line is lost. Add a line `x-trustbutmask-auth: <contents of request.token>` to that value.
- **`[TrustButMask] Blocked the request because its request token (x-trustbutmask-auth header) does not match`:** The token in settings.json or in the app's connection settings differs from `request.token` (for example, the token file was deleted and TrustButMask made a new one). Run the install script again. If you started TrustButMask yourself, restart it. If the token line is in your shell or in settings you wrote yourself, change that value to the current token; for Cowork, change the header value in the app's connection settings.
- **`[TrustButMask] Blocked the request because the request token file could not be created`:** TrustButMask could not write to the vault file's folder (by default `~/.local/state/trustbutmask/`), so it could not create `request.token` when it started. Find the cause in the `[warn]` lines of the log, fix the permissions or disk space, then restart TrustButMask. The token is read only at start, so fixing the cause alone does not clear this.
- **`[TrustButMask] Could not connect to the API server: …`:** TrustButMask is running but could not reach the Anthropic API (or the upstream you set). If it was a brief drop, such as right after waking from sleep, Claude Code resends, so there is nothing to do (one line is left under **Blocked & errors** in the dashboard's **Stats** tab). If it goes on, check your internet connection and VPN, and check that the API address in the dashboard's **Manage** tab is right (to change it, edit `upstream` in the config file and restart). The code in parentheses is the cause: `ENOTFOUND` means the address was not found (DNS), `ETIMEDOUT` and `UND_ERR_CONNECT_TIMEOUT` a timeout, `ECONNREFUSED` a refused connection, and certificate codes (`SELF_SIGNED_CERT_IN_CHAIN` and so on) are common when company security software or a company proxy intercepts HTTPS. The same code is in the TrustButMask log.
- **`[TrustButMask] Blocked the request because the vault file could not be saved`:** The disk is full, or there is no permission to write to the vault file's folder (by default `~/.local/state/trustbutmask/`). Once you fix the space or permissions, requests go out again from the next one. Sending without saving could make placeholders restore to the wrong values after a restart, so until it saves, every request it checks (`/v1/messages`, `count_tokens`) is blocked.
- **`[TrustButMask] One string holds too many separate encoded pieces (…). …`:** You read a very large file or output (encoded data, a binary dump and so on). It was blocked because it cannot all be checked. Take that content out of the conversation (`/rewind`, `/clear`).
- **`[TrustButMask] One value to mask is too long. …`:** One value to mask is over 30,000 characters as written in JSON (a very long run of dotted numbers caught as an IP, a very large key block, a long token in minified code and so on; a value with many quotes or backslashes, even when shorter). Such a value cannot be masked, so the request was blocked. As long as that text stays in the conversation, requests keep being blocked, so take it out of the conversation (`/rewind`, `/clear`), and do not read it again: it is blocked each time it is read.
- **`[TrustButMask] There are too many values to mask, counting the remembered values. …`:** All the values to mask, written together as a regex (with special characters escaped), are over 1,000,000 characters long. The values remembered so far usually take a few KB, so this usually means you read a text holding a great many values (a long run of dotted numbers, dozens of tokens, a log with tens of thousands of different IPs and so on). Values newly found in that request are not remembered, so taking that text out of the conversation (`/rewind`, `/clear`) clears it. If requests keep being blocked without such a text, remembered values have piled up, so forget the ones you do not use in the dashboard (under **Remembered values** in the **Manage** tab, by type or all of them).
- How to restart after editing code or the config file yourself, how to stop TrustButMask and where the logs are: [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask). Settings changed in the dashboard apply right away, without a restart.

### When a tool run is stopped

- **Claude says `Blocked by TrustButMask: the placeholder … may not be used in …` and looks for another way:** It hit the rule that masked values are not restored into that tool ([restore policy (Korean)](../how-it-works.md#복원-정책)). This is normal. But if the stopped value is not a secret (a hash, a build number and so on), it is a false positive: see [When values are masked by mistake](#when-values-are-masked-by-mistake). Common cases:
  - Putting a password or key into a Bash command (`curl` and so on): Claude usually switches by itself to reading it from an environment variable or a file.
  - A masked domain, account ID or ARN going into a command that sends outside, such as `gh`, `aws`, `git push` or `docker push`: run that command yourself in a terminal, or have Claude write it to a script file and then run the script.
  - A masked value going into WebFetch or an MCP tool: values are not restored into these tools. If the value is really needed, enter it yourself.
- **Claude says `Blocked by TrustButMask: … dashboard token`:** Claude tried to open the dashboard. The dashboard is for you only, so open it yourself with `trustbutmask dashboard --open`.
- **Claude Code cannot edit a file:** If the file already holds text shaped like a placeholder, the hook stops edits to it ([known limits (Korean)](../how-it-works.md#알려진-한계)). Edit that file yourself.
- **`Blocked by TrustButMask: the label-guard hook failed (…)`:** The hook that checks for leftover placeholders failed itself and stopped the tool. If it keeps happening when you retry, report it as in [When it looks like a TrustButMask bug](#when-it-looks-like-a-trustbutmask-bug) below.

### When images or PDFs cause a block

While the file stays in the conversation, the next requests are blocked too. The fix in every case is to take that file out of the conversation (go back to before you attached it with `/rewind`, or use `/clear`).

- **`[TrustButMask] Blocked the request because images and PDFs are set not to be sent…`:** Images & PDFs is set to **Don't send the request** in the **Settings** tab. To send them, see [Sending images and PDFs](#sending-images-and-pdfs) above.
- **`[TrustButMask] Blocked the request because values to mask (…) show in the text of an image or PDF`:** `inspectBinary` in the config file is set to `"block"`, and a value to mask showed in the file. Send a new capture in which the value does not show, or write the text out and send that. To leave out only that file and send the rest instead of blocking, remove `inspectBinary` to go back to the default.
- **`[TrustButMask] Blocked the request because the text in an image or PDF could not be checked (…)`:** `inspectBinary` in the config file is set to `"block"` (with `inspectFail` at its default, `"block"`), and the OCR inspector is missing or the check failed. With the default settings, the request is not blocked and only that file is left out; with `inspectFail` set to `"send"`, the file is sent without a check. Follow the reason in parentheses and what the message says to do after it. If the OCR inspector is missing, install it with `trustbutmask inspector-setup`.
- **`[TrustButMask] Blocked the request because the metadata of an image or PDF could not be cleaned…`:** `binaryCleanFail` in the config file is set to `"block"`. To send such files as they are, change it to `"send"`.

### When the dashboard does not show

- **The dashboard shows only "There is no token, so no data can be shown":** You opened it at an address without the token (for example, an address you bookmarked from an open page), or the token changed. Open it again with `trustbutmask dashboard --open` ([stats dashboard (Korean)](../operations.md#통계-대시보드)).

### When it looks like a TrustButMask bug

The errors below are TrustButMask bugs. The request was blocked so that no value goes out, so sending the same request again may keep being blocked. As described in [Reporting a problem](#reporting-a-problem), paste the diagnostic summary into the bug form (**버그**) of a GitHub issue, along with what each item below asks for. The log is where [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask) says for the service, or in the terminal output if you started TrustButMask with `npm start`.

- **`[TrustButMask] The final check just before sending found a value that was not masked…`:** The diagnostic summary includes up to 3 of these, most recent first, under `Final check diagnostics`, so there is nothing else to attach. They hold only types and positions, no values, and are used to reproduce the problem. If the summary has no such line (you reset the records, 100 or more blocks and errors have piled up since, or TrustButMask ran with memory only and restarted) or you cannot open the dashboard, attach the whole `[block]` line at that time from the log (the `[diag: …]` at the end of the line holds the same content).

  ```sh
  grep 'The final check just before sending' ~/Library/Logs/trustbutmask.log | tail -5                 # macOS
  journalctl --user -u trustbutmask | grep 'The final check just before sending' | tail -5             # Linux
  ```
- **`[TrustButMask] Could not restore the placeholders in the response to their original values: …`:** This also shows when the connection drops while a response is coming in. If it keeps happening when you retry, attach the full error text from the Claude Code screen (after reading it to make sure no values are in it). It is not in the log.
- **`[TrustButMask] An internal error occurred` or `[TrustButMask] Blocked the request because of an internal error while masking (…)`:** Attach the error type in parentheses (`RangeError` and so on) and the `[block]` and `[error]` lines from the log. The error's content may hold values from the request, so only its type is kept (for system errors such as saving a file, the content is kept).
- **`[TrustButMask] The API response is not in the expected format` or `[TrustButMask] Blocked the request because an image or PDF that should be left out is in a place that cannot be changed…`:** These are rare. Attach the full error text. The image or PDF one clears once you take that file out of the conversation.

### Anything else

- If the wrong values get masked (false positives), see [When values are masked by mistake](#when-values-are-masked-by-mistake) above.
- If nothing above solves it and it is urgent, you can disconnect for a while under **Proxy connection** in the **Manage** tab. Once disconnected, requests from newly opened sessions skip the proxy and go out without protection, so decide by what you will be working with ([Disconnecting the proxy for a while](#disconnecting-the-proxy-for-a-while)).
- If nothing above solves it, see [Reporting a problem](#reporting-a-problem) below.

## Restarting and stopping TrustButMask

This is for the service registered by the install script. If you started TrustButMask yourself with `npm start`, stop it with Ctrl-C in that terminal.

| Task | macOS (launchd) | Linux (systemd) |
|---|---|---|
| Restart (after editing code or `config.json` yourself; settings changed in the dashboard apply right away) | `launchctl kickstart -k gui/$(id -u)/com.trustbutmask` | `systemctl --user restart trustbutmask` |
| Stop (before deleting the vault file) | `launchctl bootout gui/$(id -u)/com.trustbutmask` | `systemctl --user stop trustbutmask` |
| Start again after stopping | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.trustbutmask.plist` | `systemctl --user start trustbutmask` |
| Log | `tail -f ~/Library/Logs/trustbutmask.log` | `journalctl --user -u trustbutmask -f` |

- On macOS, `kickstart` does not start it after you stopped it (`bootout`), so use the "Start again after stopping" command. On both OSes it is set to come back up when it goes down, so `kill`ing the process does not stop it.
- **If you changed the port,** run the install script again (`trustbutmask install`, with the environment variables you installed with). The port is part of `ANTHROPIC_BASE_URL` in settings.json, so if you only restart TrustButMask, Claude Code sends to the old port and every request fails.
- If it fails to start, the service manager keeps starting it again, and meanwhile every Claude Code request fails. Check the cause in the log. Common causes:
  - A JSON syntax error in `config.json`
  - A bad entry in `domains` (it must have a dot and end in 2 or more letters, as in `a.bc`, or start with `xn--`)
  - The vault file exists but its key (Keychain, Secret Service, `vault.dpapi`, `vault.key`) is missing or does not match. `vault.dpapi` opens only for the Windows user who created it. Restore the key or delete the file (remembered values are lost).
  - The key store is locked (the log says `Could not read the key from the key store`). Log in and unlock the Keychain or keyring, and it runs normally at the next restart. This is common on Linux when it starts right after boot with linger.
  - `TRUSTBUTMASK_VAULT` is set to something other than `memory` or `file`.

## Disconnecting the proxy for a while

To use Claude Code without the proxy for a while, without uninstalling, click **Disconnect** on the **Proxy connection** line in the dashboard's **Manage** tab. In a terminal, run `trustbutmask disconnect`, and `trustbutmask connect` to reconnect (`trustbutmask status` only shows the state). `npm run disconnect` and `npm run connect` in the TrustButMask folder do the same (the old names `npm run off` and `npm run on` also work). Both handle only the address the install script put in settings.json, so if you put the address in by hand (including installing with `--no-settings`), remove that value yourself.

- Disconnecting removes only `ANTHROPIC_BASE_URL` and the request token line (`x-trustbutmask-auth` in `ANTHROPIC_CUSTOM_HEADERS`, [install script (Korean)](../operations.md#설치-스크립트)) from settings.json, and connecting puts the same values back. It does not just turn off masking: Claude Code stops going through the proxy at all. TrustButMask keeps running (the dashboard still opens), and the hooks, the vault file, the settings and the `--harden` keys stay as they are. When you reconnect, the earlier placeholder numbers carry on as before. TrustButMask makes no path that lets requests through without protection.
- Once disconnected, requests from **newly opened sessions** skip the proxy and go out without protection. Sessions that were open keep going through it and are masked until you close and reopen them (Claude Code does not pick up env values removed during a session. This was confirmed with v2.1.332, but it is not promised behavior, so to use a session disconnected, reopen it).
- Connecting masks open sessions too, from their next message (env values added during a session apply right away). What went out while disconnected cannot be undone, and the next request of that session rebuilds the prompt cache once.
- If you resume an earlier conversation while disconnected (`--resume`, `--continue`), its earlier content also goes out without protection. The conversation history Claude Code saved holds the restored original values, so values that were masked before also go out as real values. In that case the [session start status](#status-at-session-start) hook warns you before you send the first message. If you connect at that point, that session is masked too.
- What you send while disconnected does not go through the proxy, so it does not show in the stats, the request count or the Exposed secrets list. The warning that you are disconnected stays at the top of the dashboard's **Overview** tab, with the time you disconnected.
- All installed profiles (`CLAUDE_CONFIG_DIR`) are connected and disconnected together. The following settings files are left alone, and the **Manage** tab (in a terminal, `trustbutmask connect` and `disconnect`) shows their paths and the reasons: files whose `ANTHROPIC_BASE_URL` was changed to another address, profiles whose file was deleted (it is not created again), files without the hook that checks for leftover placeholders (for example, changed by a pre-install copy or a dotfiles sync while disconnected; connecting without the hook would leave tool input unchecked, so run the install script again), and files that are not a valid JSON object. Profiles that changed like this after you disconnected (except those whose file was deleted) keep showing as disconnected even though connecting does not touch them (new sessions do not go through the proxy). Conversely, if there is a disconnect record but the address is back in settings (put in by hand), the record is deleted when the state is read and when TrustButMask starts.
- If you run the install script again (`trustbutmask install`) while disconnected (an update, a port change), it stays disconnected and only the address to put back when connecting is recorded anew. `uninstall` deletes the disconnect record too. When the background service is removed, other profiles left disconnected are reported separately: their hooks and install records remain (connecting them as they are would send to a stopped TrustButMask).
- The ⚪ in the session start line shows only when that session's profile (`CLAUDE_CONFIG_DIR`) was disconnected. Profiles that were not installed, or that the switch did not touch, stay 🔴.
- In these cases the switch does not work for a session. If the project's `.claude/settings.json` or `.claude/settings.local.json` has `ANTHROPIC_BASE_URL`, that value wins over the user settings. If you exported `ANTHROPIC_BASE_URL` in your shell, the settings.json value wins while connected, but once disconnected, new sessions use the shell value.

## Updating

```sh
trustbutmask update
```

It shows the new version and the to-do items from the CHANGELOG for the versions in between (in English where a version has them, else in Korean), and asks whether to go on. Enter `y`, and it downloads the new commits in the cloned folder and, for each installed profile, runs the install script again with the options and environment variables used at install (this restarts the service and sets the hook and Node paths again). To go on without being asked, add `--yes`. What changed is in the [CHANGELOG (Korean)](../../CHANGELOG.md).

- In these folders it changes nothing and stops: a cloned file was edited, a commit is checked out instead of a branch, there are commits not on the remote, or there is no remote branch to follow. This is so that your changes or commits are not overwritten. New files (untracked files) do not matter.
- It downloads the new commits of the cloned branch (usually main). It only fast-forwards; it does not merge or rebase.
- If the new version needs a newer Node than the current one, it undoes the downloaded commits right away and shows how to install Node. At that point none of the new code has run yet. After upgrading Node, run the install script once more (that sets the Node the `trustbutmask` command uses), then update again.
- If the install script fails, the download is not undone, because the new TrustButMask may already have written the vault file (see the last item below). After fixing the error, run `trustbutmask update` again, and it asks whether to run the downloaded version's install script again from the start. The same goes for an update stopped partway after downloading (Ctrl-C and so on), and for a `git pull` by hand after that. If an even newer version came out meanwhile, it downloads that and installs them together (if that version does not run on the current Node, it rolls that back and finishes only the downloaded version), and if the network is down, it finishes only the downloaded version. This state is kept in `~/.local/state/trustbutmask/update-pending` as the downloaded commit and the cloned folder, and is dropped if that commit is not an ancestor of the current commit (stopped before downloading, rolled back).
- The install options are saved per profile in `~/.local/state/trustbutmask/installed-run<tag>.json` at every install (one per profile, split by `CLAUDE_CONFIG_DIR`). Profiles installed with a version from before these records are installed again with the environment variables put in the service (with no background service, only the port in the settings' address) and the default options, and you are told so. If you used `--no-settings` or `--dev` then, run the install again yourself with that option once the update finishes. From the next install on, records are kept.
- Profiles whose settings file is gone (the folder was deleted without uninstalling) are skipped, and you are told. Installing again would create that folder anew.
- There is only one background service, and it carries the environment variables of the profile installed last. The update runs the other profiles first with `--no-service` and that profile last, to keep those values. If there is no background service, the update does not create one.

If the `trustbutmask` command is missing (the first update after installing with 0.8.0 or earlier, or when the **Command** line of the install output was a warning), do it yourself. When upgrading from 0.8.0 or earlier, doing this once creates the command.

```sh
cd trustbutmask            # the folder you cloned when installing
git pull
node scripts/install.mjs   # registers and starts the service again and sets the hook and Node paths again
```

- Run it with the options (`--no-service`, `--no-settings`) and environment variables (`TRUSTBUTMASK_PORT`, `TRUSTBUTMASK_CONFIG`, `TRUSTBUTMASK_VAULT_FILE`, `TRUSTBUTMASK_VAULT`, `CLAUDE_CONFIG_DIR`) you installed with. The install script writes the service again with the current shell's values, so if you leave them out, the config file, the port and the vault file location go back to their defaults (with a different config file, it runs without your words and domains to mask). Check the values used at install like this:

  ```sh
  grep -A12 EnvironmentVariables ~/Library/LaunchAgents/com.trustbutmask.plist   # macOS
  systemctl --user cat trustbutmask | grep Environment                            # Linux
  ```

- Running the install script again does not overwrite existing values in settings.json or config.json. Keys added earlier with `--harden` stay too.
- Also run the install script again when you moved the folder or switched Node to another path (for example, changed the version with nvm). The service and the hooks are registered with the absolute paths of Node and this folder. If the registered folder or Node is gone, the hooks do not run, and if the background service used them too, TrustButMask is off or cannot start the next time, so requests fail. Then the session start line (🔴) and the `trustbutmask` command tell you what is gone and what to do. The options and environment variables you installed with are in `~/.local/state/trustbutmask/installed-run*.json`.
- If you use `npm start` without installing, start it again in that terminal after `git pull`. Open Claude Code with the request token (`ANTHROPIC_CUSTOM_HEADERS="x-trustbutmask-auth: $(cat ~/.local/state/trustbutmask/request.token)" ANTHROPIC_BASE_URL=http://127.0.0.1:9608 claude`; the start line of the TrustButMask log shows it too).
- The first request right after a restart masks the earlier conversation again, so if any string is masked differently than before (one holding a value learned later, for example), the prompt cache breaks from that point. When values are remembered only in memory (`TRUSTBUTMASK_VAULT=memory`, or no key store), numbers are assigned again and the cache may break from the start.
- If you do not restart, `The updated code is not running yet` shows below the session start line and as a warning in the dashboard's **Overview** tab ([Status at session start](#status-at-session-start)).
- If you go back to an earlier version (`git checkout <commit>`), it may fail to read the vault file the new version wrote and block every request (no values go out). Before going back, read the notes in the CHANGELOG for the versions in between.

## Screen language

The dashboard, the `trustbutmask` command, notice hooks such as the session start line, and the block messages shown in Claude Code all use one language, Korean or English. The message of the hook that stops tool runs ([leftover placeholder check hook (Korean)](../operations.md#자리표시자-잔존-검사-훅)) is always English, as Claude reads and follows it. There are two places to change it.

- On the dashboard, in the **Info** part of the **Manage** tab, click **한국어** (or **English**) on the **Language** line. The page loads again.
- In a terminal, run `trustbutmask language ko` (or `en`). Run without a value, it shows the current language and why it is that one. Without the command installed, run `npm run language -- ko` in the cloned folder.

A new language is used from the next text on, without restarting TrustButMask. Other dashboard windows already open change when you reload them. It is kept in one file, `~/.local/state/trustbutmask/language`. **Uninstall and keep remembered values** leaves this file; **Uninstall and delete everything** deletes the whole folder.

Without that file, the language is this:

- If TrustButMask was installed with a version from before the English one (there are install records), Korean. An update makes the install script write Korean into the file.
- Otherwise, the OS language. On macOS that is the first preferred language in System Settings; on Linux and WSL the first of `LC_ALL`, `LC_MESSAGES` and `LANG` that is set. If it starts with `ko` it is Korean; anything else (nothing set included) is English. WSL does not read the Windows language, so with the distribution's default `LANG` of `C.UTF-8` it is English even on a Korean Windows. A new install writes this language into the file and shows, in both languages, a line with the command that switches to the other one. Started with `npm start` without installing, the same line is in the start log.

The `trustbutmask` command file and the session start hook in settings.json hold a message for when the TrustButMask folder or Node cannot be found, written in the language at install. Until you install again or update after changing the language, only that message stays in the old language. The message for a Node too old to run comes in both languages.

## Status at session start

This is a `SessionStart` hook that tells you in one line, whenever a Claude Code session starts (including `/clear` and resuming a conversation), whether TrustButMask responds. When TrustButMask is off, Claude Code only reports a connection error, so the hook shows the cause first. The install script adds it together with the hook that checks for leftover placeholders, and `uninstall` removes both. It only reports the status and plays no part in protection.

| Line you see | What it means |
|---|---|
| `🟢 TrustButMask: Protected. Masking personal data and secrets before sending (127.0.0.1:9608)` | TrustButMask responds (protected) |
| Below the 🟢 line, `⚠️ The updated code is not running yet …` | The code in this folder changed after TrustButMask started (`git pull`, or your own edits committed). The running TrustButMask is the old code, so security fixes do not apply either. Restart it as in [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask). It compares the package.json version and the git commit, so it also shows for updates that changed only docs, and does not notice uncommitted edits. It also shows as a warning in the dashboard's **Overview** tab and in the diagnostic summary |
| Below the 🟢 line, `⚠️ The OCR inspector is not installed, so …` | Without the OCR inspector, images and PDFs are left out meanwhile. Install it with `trustbutmask inspector-setup` (if the line says `The OCR models are missing`, run it again). If it still shows after installing, either the OCR inspector could not be started in the sandbox (no bubblewrap on Linux, a system that blocks user namespaces, a Python in a folder that contains the home folder, a sandbox that does not block what it must), or the OCR engine could not read the numbers on its check line (the log says `OCR did not read its check line`; if installing again gives the same result, report it to the project). The log (`[inspector]` lines) has the reason, and running `trustbutmask inspector-setup` again tells you at its last step what is wrong. TrustButMask does not need a restart. It tries starting the OCR inspector again in the background (at most once every 2 minutes, or once every 30 seconds while the dashboard is open), and once that succeeds, the line is gone from the next session on. The same notice shows as a warning in the dashboard's **Overview** tab. Depending on the settings, it can block the request instead of leaving the file out, or send without a check ([`inspectBinary` and `inspectFail`](#images-and-pdfs)) |
| Below the 🟢 line, `⚠️ The key store command (secret-tool) is missing, so …` or `⚠️ There is no key store, so …` | There is nowhere to keep the vault file's key, so remembered values are kept in memory only. Masking goes on as before, but each time TrustButMask restarts, placeholder numbers start over and no stats are kept. If it says `secret-tool` is missing: on a computer you log in to with a desktop, set up the `libsecret-tools` package and a keyring (GNOME Keyring or KWallet), then restart TrustButMask (if you install only the command, without a keyring, the line changes to `There is no key store` at the next start). On a computer used only as a server or over SSH, the keyring cannot be unlocked, so installing one may keep TrustButMask from starting at all; keep the key in a file as in [Where the key is kept](#where-the-key-is-kept). If it says `There is no key store`: on a desktop, set up a keyring; on a computer used only as a server or over SSH, or in WSL where DPAPI cannot be used, keep the key in a file. If you use memory only on purpose, turn this line off with `TRUSTBUTMASK_VAULT=memory`. It also shows as a warning in the dashboard's **Overview** tab and in the diagnostic summary |
| Below the 🟢 line, `⚠️ Unprotected types: Password or key …` | Some types are turned off in [Types to protect (Korean)](../configuration.md#보호할-유형-skipkinds) in the dashboard's **Settings** tab. Values of those types go out as real values (images and PDFs showing them are not left out, and requests are not blocked either). When the work is done, turn them back on there |
| Below the 🟢 line, `⚠️ There are N secrets exposed to Anthropic …` | Some secrets are still in the [Exposed secrets (Korean)](../operations.md#화면-구성) list in the dashboard. After replacing the keys, reset the list in the dashboard, and the line is gone from the next session on. When new ones are found during a session, the [exposed secrets notice hook (Korean)](../operations.md#노출된-비밀-알림-훅) tells you |
| `🔴 TrustButMask: The installed folder (…) is gone …` or `🔴 TrustButMask: The Node set at install (…) is gone …` | You moved or deleted the installed folder, or deleted the Node used at install (for example, removed that version with nvm). The hooks that use that folder or Node do not run, so the check for leftover placeholders is skipped too, and if the background service also used that folder or Node, TrustButMask is off or cannot start the next time, so requests fail. If you deleted the folder, clone it again and run the install script again in the cloned folder, or uninstall ([When requests fail](#when-requests-fail)). If you moved the folder, run the install script again in the new folder; if you deleted Node, install Node, then run the install script again (see moving the folder in [Updating](#updating)). The install script puts this check into the hook command, so this line shows even when the hook file is missing |
| `🟡 TrustButMask: not responding …` | TrustButMask is off or is failing to start. As it is, every request fails. Check the log, as in [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask). If `TrustButMask started: http://127.0.0.1:<port>` in the log and the port in this line's parentheses differ, the ports disagree, so run the install script again |
| `🔴 TrustButMask: unexpected response from … (HTTP …)` | Either TrustButMask was not restarted after an update and the old code is running, or another program is on that port (including a development server that answers 200 to every address, or another local proxy). If it is another program, requests may go out without protection. If you did not run the install script again after an update that changed the default port, it may be another program on the old port, so run the install script again |
| Below a 🟡 or 🔴 line, `⚠️ TrustButMask answers on 127.0.0.1:9608 …` | The session sends to another address, but TrustButMask answers on the default port. Usually the install script was not run again after an update that changed the default port. Running it again with the options and environment variables you installed with ([Updating](#updating)) changes the address the install script put in to the new port. If you installed with `--no-settings` or put the address in yourself, change it yourself |
| `🔴 TrustButMask: this session sends straight to … without going through the proxy (CLAUDE_CODE_USE_… is on)…` | The settings send to a cloud such as Bedrock, Vertex AI or Foundry, which does not use `ANTHROPIC_BASE_URL`. This session's requests skip the proxy and go out without protection (see the list below) |
| `🔴 TrustButMask: because of the environment variable …, Claude Code sends its requests, before they are masked, along with its login details, to that proxy in plain text …` | A proxy environment variable (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, lowercase included) is set in your shell or in `env` of settings.json, and `NO_PROXY` or `no_proxy` does not exempt the address of TrustButMask on this computer. Claude Code sends even requests to `http://127.0.0.1` through that proxy, so the company proxy receives the original text before masking and your login details in plain text, and requests never reach TrustButMask (see the list below) |
| `⚪ TrustButMask disconnected: …` | [The proxy connection is disconnected](#disconnecting-the-proxy-for-a-while), so this session's requests skip the proxy and go out without protection. If you resumed a conversation, `⚠️ This is a resumed conversation, so its earlier messages also go out without protection` is added below. If you connect before sending the first message, this session is masked too |
| `🔴 TrustButMask: this session does not go through the proxy because ANTHROPIC_BASE_URL …` | `ANTHROPIC_BASE_URL` is not set, or is not an address on this computer (`http://127.0.0.1`, `http://localhost`). This session's requests go out without protection |

- If you see the cloud (`CLAUDE_CODE_USE_…`) line: TrustButMask supports only settings that send directly to the Anthropic API. To go through TrustButMask, turn off that environment variable (in your shell or in `env` of settings.json) and switch to sending directly to the Anthropic API with a subscription login or an API key. If you must keep using the cloud, TrustButMask cannot protect you.
- If you see the proxy environment variable line: add `export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1"` to the shell settings that start Claude Code (`~/.zshrc` and so on) and restart Claude Code (if the address uses `localhost`, add `localhost`; Claude Code does not treat the two as the same address). If `env` in settings.json already has `NO_PROXY`, it replaces the shell's `NO_PROXY` entirely, so add it to that value instead of the shell (likewise for `no_proxy`, each name with its own). When you add a new one there, include your internal host entries too, for the same reason. The install script, `trustbutmask connect` and `trustbutmask status` warn under the same conditions (like Claude Code, they also layer the proxy variables and `NO_PROXY` in `env` of settings.json over the shell values). `trustbutmask connect` warns after connecting and exits with code 1. Until it is fixed, disconnect with `trustbutmask disconnect` and close open sessions (disconnecting does not apply to open sessions). **Connect** in the dashboard is done by the background service, which cannot know the environment variables of the shell that starts Claude Code, so it does not warn. The hook judges by the rules measured with Claude Code 2.1.335 (comma or space separated, `*`, exact hosts, `.localhost`, IPv4 CIDR, `host:port`, either of `NO_PROXY` and `no_proxy`), and treats any other shape as not exempting the address.
- The hook asks `/_trustbutmask/health` at that address, within 1 second, only when `ANTHROPIC_BASE_URL` is `http://127.0.0.1` or `http://localhost`. It sends nothing to any other address. This path is not forwarded upstream and returns only a 200 with no content (it carries headers only when there is something to report: why remembered values are kept in memory only for lack of a key store, why the OCR inspector is not ready and what is done with images and PDFs meanwhile, the version that needs a restart, the number of exposed secrets and when the latest was found, and the names of unprotected types. It carries no placeholders or values).
- This line shows only on screen (`systemMessage`) and does not enter Claude's conversation context. If the hook fails, the session starts anyway.
- It shows only in the terminal (CLI). The VS Code extension runs the hook but does not show this line on screen (as of v2.1.332). In the extension, check the status at the top of the [stats dashboard (Korean)](../operations.md#통계-대시보드). The Code tab of the Claude desktop app also runs the hook, but in sessions opened without the Gateway connection, the 🔴 line from the hook did not show on screen (app 18.57950). In the Code tab, the app's connection settings decide where requests go, so the status at the top of the dashboard shows "Protected" even without the Gateway connection; check the app's connection settings instead. Once something has been masked in that session, you can also tell by whether the session appears in the **Folders & sessions** list in the **Stats** tab (which sessions are listed is described with **Folders & sessions** under the **Stats** tab in [screen layout (Korean)](../operations.md#화면-구성)).
- If no line shows in the terminal, the hooks are off or could not run. settings.json may have a value Claude Code rejects, so that the whole file was not applied, and then requests do not go through the proxy either ([known limits (Korean)](../how-it-works.md#알려진-한계)). `/status` shows the files that were not applied, and `claude doctor` shows why. If a setting turns off all hooks, such as `disableAllHooks` in the project settings, the hook that checks for leftover placeholders is off too ([leftover placeholder check hook (Korean)](../operations.md#자리표시자-잔존-검사-훅)).
- To add it by hand, add this to settings.json (with node as an absolute path too, as for the [leftover placeholder check hook (Korean)](../operations.md#자리표시자-잔존-검사-훅)). If you moved the vault file (`TRUSTBUTMASK_VAULT_FILE`), put the same environment variable before the command (the install script does this for you).

  ```json
  {
    "hooks": {
      "SessionStart": [
        { "matcher": "startup|resume|clear", "hooks": [{ "type": "command", "command": "/absolute/path/node /absolute/path/trustbutmask/hooks/session-status.mjs", "timeout": 5 }] }
      ]
    }
  }
  ```

## Where the key is kept

This is where the key that opens the vault file (`vault.bin`) is kept. The environment variable that changes it (`TRUSTBUTMASK_VAULT`) is described in [configuration (Korean)](../configuration.md#환경변수).

- By default, the key is in the OS key store. On macOS, it is the Keychain item `trustbutmask`; on Linux, the Secret Service (`secret-tool`, GNOME Keyring or KWallet) item `service=trustbutmask account=vault-key vault=<absolute path of the vault file>`. On Linux, `secret-tool store` overwrites an item with the same attributes, so each vault file gets its own item. That is why the key cannot be found if you move the vault file.
- In WSL without the Secret Service, Windows DPAPI is used. Through `powershell.exe` (WSL interop), the key is encrypted, bound to the current Windows user, and the result is kept in `vault.dpapi` (permissions 0600) next to the vault file.
  - Protection: even if the folder or the distribution's disk leaks whole, the key cannot be opened outside that Windows account. Programs running as the same Windows user can open it (the same level as GNOME Keyring).
  - Priority: if the Secret Service is there, it is used first. Once `vault.dpapi` exists, that file is used from then on, even if a keyring appears.
  - When PowerShell cannot be used: interop is off (`[interop] enabled=false` in `/etc/wsl.conf`), company policy blocks PowerShell, or it does not answer within 30 seconds. Before `vault.dpapi` is created, this counts as having no key store (memory only); after it is created, TrustButMask does not start.
  - `powershell.exe` is looked for on PATH and in `/mnt/c/Windows/System32/WindowsPowerShell/v1.0/`. If you mounted the drives elsewhere (`automount` `root`) and removed Windows paths from PATH (`appendWindowsPath=false`), the systemd service cannot find it.
- `vault.dpapi` opens only for the Windows user who created it. If you move the distribution to another PC (`wsl --export`, `--import`) or an administrator resets the Windows password, it cannot be opened and the remembered values are lost. Then delete `vault.bin` and `vault.dpapi` together and start fresh.
- When there is no key store at all (`security` or `secret-tool` is missing, a place without the Secret Service such as a server, WSL with interop off, Windows), TrustButMask warns only if there is no vault file yet, and runs with memory only. On restart, placeholder numbers start over and stats are off. Warnings in the service log are easy to miss, so it also reports this in the [session start line](#status-at-session-start), as a warning in the dashboard's **Overview** tab and in the diagnostic summary (not when you turned it off on purpose with `TRUSTBUTMASK_VAULT=memory`). On Linux, the install script also tells you when `secret-tool` is not where TrustButMask looks for it. The service may not inherit the shell's PATH (when it starts at boot, on servers), so it looks only in system paths such as `/usr/bin`; when you start it by hand, it looks on the shell's PATH. If a vault file already exists, TrustButMask does not start, so the install script reports this as the first item of **Next steps**. Even after you install `libsecret-tools`, a keyring must be running for TrustButMask to create and keep a key after a restart. Without a keyring it runs with memory only again, and if the keyring is locked or has no default collection, it does not start, as described below. Where no keyring can be used, use `TRUSTBUTMASK_VAULT=file` or `memory`.
- If the key store exists but fails (locked, access denied), TrustButMask does not start. Running with memory only in that case would mean running all along without remembering values, with no one noticing. Such failures are usually temporary, so if the store is unlocked when the service starts TrustButMask again, it runs normally. If an unlock or allow prompt appears, starting waits until you answer it.
- If the vault file exists but its key cannot be opened, TrustButMask does not start (making a new key would leave the existing file unreadable for good).
- `TRUSTBUTMASK_VAULT=file` creates the key as a `vault.key` file. It is in the same folder as the vault file, so if the folder is copied whole or a backup leaks, both leak together and the encryption means nothing. Turn it on only where there is no key store and you need values remembered across restarts. It warns at every start.
- `TRUSTBUTMASK_VAULT` is passed to the service from the shell at install. To change it, run the install script again from a shell where the new value is set (changing it only in the shell and restarting the service does not apply it, [environment variables (Korean)](../configuration.md#환경변수)).
- Once `vault.key` exists, that file is used even without the environment variable (by the install script and the dashboard too). To go back to the OS key store (including DPAPI in WSL), stop TrustButMask and delete `vault.bin` and `vault.key` together (remembered values are lost).

## Config file

You usually change settings in the dashboard. The keys below are the ones the screen text tells you to change in the config file. The full list of keys is in [configuration (Korean)](../configuration.md).

The config file is `~/.config/trustbutmask/config.json`. You can change its location with `TRUSTBUTMASK_CONFIG`. To write it yourself, copy the example, [config.example.json](../../config.example.json), in the TrustButMask folder:

```sh
mkdir -p ~/.config/trustbutmask && cp config.example.json ~/.config/trustbutmask/config.json
```

The example entries (a person's name, example domains and so on) are masked for real if you leave them in, so remove them all and put in your company's values. After editing, restart TrustButMask or click **Apply file changes** in the warning in the dashboard's **Overview** tab. A small file looks like this:

```json
{
  "port": 9608,
  "dictionary": ["Project Falcon"],
  "domains": ["acme-internal.example.com"]
}
```

### Images and PDFs

The text inside images and PDFs (base64) cannot be replaced before sending. So when sending, TrustButMask reads their text and leaves out files where a value to mask shows, or blocks the request (images can also be sent with the spots holding values redacted in black), and it cleans the metadata of the files it sends ([metadata cleanup (Korean)](../how-it-works.md#이미지pdf-메타데이터-정리)). How to use this is in [Sending images and PDFs](#sending-images-and-pdfs), how much it misses is in [known limits (Korean)](../how-it-works.md#이미지pdf), and the text recognition engine is in [engine selection notes (Korean)](../binary-inspect.md).

When `allowBinary` is left out, it follows `inspectBinary`:

| `inspectBinary` | Default of `allowBinary` |
|---|---|
| `"strip"` (default), `"block"`, `"redact"` | `true` (checks, then sends) |
| `"off"` | `false` (blocks requests holding images or PDFs) |

Files are sent without a check only when you write both `"inspectBinary": "off"` and `"allowBinary": true`.

- `allowBinary`: whether to send images and PDFs. With `false`, requests holding images or PDFs are blocked. In the dashboard, you can switch to sending only when the OCR inspector can read files. If it is not installed or `inspectBinary` is `"off"`, that option is greyed out and setup instructions show below it (switching to not sending always works).
- `inspectBinary`: reads the text and QR code contents in images and PDFs and checks them against the detector and the remembered values. Between `"strip"` and `"redact"`, choose under **Images & PDFs** in the dashboard's **Settings** tab: it changes from the next request without a restart. Changing to or from `"off"` or `"block"` is read only at start, so restart TrustButMask then.
  - `"strip"` (default): leaves out only the files where a value to mask shows, and sends the rest. In place of a left-out file goes an English note telling the model it was left out, and the conversation goes on. While that file stays in the conversation, it is replaced by the same note every turn (on the Claude Code screen, the image stays in the conversation).
  - `"block"`: blocks the whole request and tells Claude Code only the types of the values found. While that file stays in the conversation, the next requests are blocked too.
  - `"redact"`: sends an image where a value to mask shows as a PNG with only the text boxes holding values redacted in black, followed by an English note telling the model it was redacted. Values that text recognition misses are not redacted and go out as they are, which is why this is not the default. When an image cannot be redacted, it is left out as with `"strip"`: PDFs, a value whose place is not known (text read turned, a photo with EXIF rotation, a value in a QR code), a redacted PNG over the API's limit for one image (10 million base64 characters), and a redaction that failed. When a value first learned from the text of this request changes the boxes to redact, the image is left out from that request only and redacted from the next. But if the image went out earlier and the new value sat where nothing was redacted then, that value has already gone out: while that value is remembered, the image is left out and the model is told it went out once. The measurements and the decision are in [redacting only the values (Korean)](../binary-inspect.md#값만-덮어-보내기).
  - `"off"`: sends without reading.
  - The text is read by a separate Python process, so first install it with `trustbutmask inspector-setup` (if the command is missing, `npm run inspector-setup` in the TrustButMask folder). Until you do, every image and PDF counts as a file that could not be read (`inspectFail`).
  - Apart from images redacted with `"redact"`, the text inside files is not changed (it only detects). For a false positive, put that value in `allow` (text in images and PDFs goes through the same detector).
  - Remembered values include this computer's username and computer name, so screenshots showing a terminal prompt are left out (with `"block"`, the request is blocked; with `"redact"`, the boxes holding those names are redacted).
- `inspectFail`: what to do with files whose text could not be read.
  - `"block"` (default): treats them the same as files where a value to mask shows. With `inspectBinary` set to `"strip"` or `"redact"`, they are left out and the rest is sent (text that was not read gives no place to redact); with `"block"`, the request is blocked.
  - `"send"`: sends them as they are.
  - Files that cannot be read: the OCR inspector is not installed, a timeout, files that cannot be opened, animated images, encrypted PDFs, PDFs over 20 pages (`TRUSTBUTMASK_INSPECT_MAX_PAGES`), PDFs with attachments that cannot be read (images or archives, text files not in UTF-8 or UTF-16, over 8MB) or with sound or video, XFA-only forms holding picture data, and so on ([list (Korean)](../how-it-works.md#이미지pdf)).
  - If the check takes long, the file counts as "still being checked" for that request and is handled by the value above. The check goes on, and its result is used from the request Claude Code sends next (if no value shows, the file goes out; even a file that went out once with `"send"` is left out or blocked if a value shows). One request waits up to 60 seconds for all its files, and the OCR inspector reads one file for up to 2 minutes. If the same file goes over 2 minutes twice in a row, it is not read again for as long as TrustButMask remembers that result. Temporary failures such as a timeout or not installed are not remembered, and the file is read again with the next request (if the OCR inspector fails to start or answers that it is not installed, it is not started again for 30 seconds).
- `binaryCleanFail`: for files whose metadata could not be cleaned, `"send"` (default) sends them as they are and `"block"` blocks the request. These are mostly encrypted PDFs, PDFs whose metadata is inside a compressed object stream, and files of an unknown format or with a broken structure ([list (Korean)](../how-it-works.md#이미지pdf-메타데이터-정리)). It is not changed on the dashboard screen.

### `port`

Default 9608. Changing it means Claude Code's `ANTHROPIC_BASE_URL` must change too, so run the install script again (see [Restarting and stopping TrustButMask](#restarting-and-stopping-trustbutmask)). The environment variable `TRUSTBUTMASK_PORT` takes precedence when set (if it was set at install, the service also starts with that value, so `port` in the file is not used).

- The **Proxy address (ANTHROPIC_BASE_URL)** line in the dashboard's **Manage** tab shows the running port. If you changed or removed it in the file and that is not applied yet, the line also shows the port the next start will use, and a warning shows in the **Overview** tab too.

### `requireRequestToken`

Default `true`. TrustButMask blocks requests without the request token (`x-trustbutmask-auth` header) or with a wrong one (400, before reading the body). This keeps other OS users on this computer from sending requests to `127.0.0.1` to make it remember values, or to find out whether a value is already remembered ([known limits (Korean)](../how-it-works.md#알려진-한계)).

- The token is in `request.token` (readable only by you) next to the vault file. The install script adds the line `x-trustbutmask-auth: <token>` to `env.ANTHROPIC_CUSTOM_HEADERS` in Claude Code's settings.json and makes that settings.json readable only by you. For Cowork in the Claude desktop app, you put it in the app's connection settings yourself ([Using Cowork in the Claude desktop app](#using-cowork-in-the-claude-desktop-app)).
- The token is required only for the requests TrustButMask checks (`POST /v1/messages`, `/v1/messages/count_tokens`). GET and HEAD, and the check request of the session start status hook, are accepted without it.
- With `false`, requests without the token are accepted too, and only the counts of matching, missing and wrong tokens are kept in the diagnostic summary. Use it when another program sends through TrustButMask and cannot add the header. It cannot be changed in the dashboard; edit the file and restart for it to apply.

## Deleting the vault file and key

To delete everything at once, uninstall with `trustbutmask uninstall --purge`. After removing the background service and the settings, it deletes all the files and keys below.

- The default location, `~/.local/state/trustbutmask/`, is deleted as a whole folder (including the OCR inspector and the AI watch mode models).
- A vault file moved with `TRUSTBUTMASK_VAULT_FILE` may be in one of your own folders, so only that file and the names only TrustButMask uses (the key file, `shadow.bin`, `held-files.json`, the dashboard token, and the notice records in `notices/`) are deleted. `stats.json`, `activity.json` and `numbering.json`, written in the same place, have common names, so they are kept and their paths are shown (they hold no values).
- The config file (shared files in the same folder are kept) and TrustButMask's log on macOS are deleted too. For a symbolic link, the link and the file it points to are both deleted.
- In the key store, all of TrustButMask's keys are deleted. There is one key per computer (on Linux, the ones kept per path are deleted too), so vault files at other paths, if any, can no longer be opened either. If the vault file cannot be deleted, the key is kept.
- If TrustButMask still responds (started with `npm start`, for example), it would write the values in its memory again, so nothing is deleted and you are told to stop it. Only a refused connection counts as stopped (a late answer because it is busy still counts as responding).
- Claude Code conversation history is not deleted (see [Cleaning up local conversation history](#cleaning-up-local-conversation-history) below).

To delete by hand: you can forget all remembered values while TrustButMask runs, with **Forget all** in the dashboard. To get rid of the vault file, stop TrustButMask and delete it with `rm ~/.local/state/trustbutmask/vault.bin`. The stats (`stats.json`), the request log (`activity.json`), the numbering generation (`numbering.json`), the record of excluded files and redacted images (`held-files.json`), the dashboard access token file and the per-session notice records (`notices/`) in the same folder hold no values, but to remove every trace, delete the whole folder. The AI watch mode candidates file (`shadow.bin`) holds values that went out and the text around them, encrypted. If you delete the vault file and restart, TrustButMask deletes it too. To delete it right away, stop TrustButMask and delete it with `rm ~/.local/state/trustbutmask/shadow.bin` (if you delete it while TrustButMask runs, the candidates in memory are written again). The AI watch mode models and tokenizers are in `~/.local/state/trustbutmask/models/` and in the OCR inspector's environment. To delete the key too:

- macOS: `security delete-generic-password -s trustbutmask`
- Linux: `secret-tool clear service trustbutmask account vault-key`
- WSL DPAPI: `rm ~/.local/state/trustbutmask/vault.dpapi`
- Key file (`TRUSTBUTMASK_VAULT=file`): `rm ~/.local/state/trustbutmask/vault.key`

## Cleaning up local conversation history

TrustButMask masks only the requests going to Anthropic. Claude Code keeps conversations on this computer in plain text, and they hold the original text from before masking (files read, prompts typed, tool results) and the replies restored to original values. TrustButMask does not change these history files (places not restored under the restore policy, and the inside of thinking blocks, keep the placeholders). **Forget** in the dashboard only clears what TrustButMask remembers; it deletes nothing from this history. If you back up or sync your home folder (Time Machine, cloud sync folders), this history is copied too.

Where it is kept (according to the [`~/.claude` folder](https://code.claude.com/docs/en/claude-directory) page of the Claude Code docs; this may change between versions):

| Location | Contents | Automatic cleanup (`cleanupPeriodDays`) |
|---|---|---|
| `~/.claude/projects/<project>/*.jsonl` and the folder of the same name | The whole conversation (prompts, tool input and results, replies, subagent conversations, large tool output) | Yes |
| `~/.claude/projects/<project>/memory/` | Auto memory | No |
| `~/.claude/history.jsonl` | The prompts you typed (the history you bring back with the up arrow) | No |
| `~/.claude/file-history/` | Copies of files from before editing (for rewinding) | Yes |
| `~/.claude/paste-cache/`, `plans/`, `tasks/`, `debug/` (when debugging is on) | Long pasted text, plans, task lists, debug logs | Yes |
| The system temp folder (macOS `/private/tmp/claude-<uid>/`) | Session scratchpads, pasted or attached images | Yes (scratchpads along with the conversation history). The OS may also delete them |

- **Shorten retention:** put `"cleanupPeriodDays": 7` or the like in `~/.claude/settings.json`. The default is 30 days and the minimum is 1. If you put a value Claude Code rejects, such as 0, the whole settings.json is not applied, so the proxy address and the hooks are lost too, and requests go out without protection ([known limits (Korean)](../how-it-works.md#알려진-한계)). To enforce it for the whole team, put it in the managed settings. The places marked "No" in the table above are not cleaned up by this setting.
- **Keep no history:** start Claude Code with the environment variable `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1`, and it writes no conversation history and no prompt history. That session cannot be resumed later with `/resume` or `--continue`, and does not show in the up-arrow history either. Whether this also stops auto memory, the rewind copies and the paste cache is not in the Claude Code docs.
- **Delete:** `/clear` does not delete anything (the earlier conversation is still there for `/resume`). `claude purge <project path>` deletes that project's conversation history, auto memory, per-session rewind copies, task lists and debug logs, its lines in `history.jsonl`, and the project's entry in `~/.claude.json` (in versions older than 2.1.288, `claude project purge`). `--dry-run` shows what would be deleted first, and `--all` deletes every project and the whole `history.jsonl`.
  - Not deleted: long pasted text (`paste-cache/`) and `plans/`, scratchpads and images in the temp folder, and `~/.claude/backups/` (copies of `~/.claude.json`, so deleted entries remain there for a while). Delete them yourself if needed.
  - Files made with `/heapdump` hold the whole conversation and are not deleted by either.
- TrustButMask itself keeps request bodies only when you set `TRUSTBUTMASK_DUMP_DIR` for debugging ([configuration (Korean)](../configuration.md)). Delete that folder when you are done.

## Uninstalling and install options

| Command | What it does |
|---|---|
| `trustbutmask uninstall` (`node scripts/install.mjs uninstall`) | Removes the background service, the hooks, `ANTHROPIC_BASE_URL` and the request token line, the file guard rules, the `--harden` keys and (for the last profile) the `trustbutmask` command. The vault file, the key, the dashboard token, the request token file, the language file and the config file (`~/.config/trustbutmask/`) stay ([how to delete them](#deleting-the-vault-file-and-key)) |
| `uninstall --purge` | After removing the above, deletes everything TrustButMask left on this computer ([Deleting the vault file and key](#deleting-the-vault-file-and-key)). It shows the list of what it will delete and deletes only after you enter `y`. Where it cannot ask (scripts), add `--yes` |
| `--no-service` / `--no-settings` | Skips registering the background service / merging settings.json |
| `--harden` | Also adds settings that turn off traffic that does not go through the proxy (`/feedback`, Remote Control, usage metrics and error reports, Artifact, claude.ai connectors and so on) and auto-updates ([list (Korean)](../security-review.md#claude-code가-프록시를-거치지-않고-보내는-것)). After that, update Claude Code yourself with `claude update` |
| `--unharden` | Removes only the keys added by `--harden` (the hooks, `ANTHROPIC_BASE_URL` and the background service stay) |
| `--dev` | Leaves this repository folder out of the file guard rules. Use it only when changing TrustButMask itself with Claude Code |

- After uninstalling, restart the Claude Code sessions that were open. Left as they are, they send to a stopped TrustButMask and every request fails. If you remove only the background service with `uninstall --no-settings`, settings.json still points to the proxy, so requests from both open and new sessions fail; if the address the install script put in is still in settings, you are told to remove it from settings too. For a profile with the proxy disconnected, you are told that it does not go through the proxy now but will fail if reconnected. After that, you can delete this folder. `settings.json.bak` is only a copy from before install, so you do not need to restore it.
- If you run the install script again while the proxy is disconnected, it does not put `ANTHROPIC_BASE_URL` in and leaves it disconnected ([Disconnecting the proxy for a while](#disconnecting-the-proxy-for-a-while)).
- Keys added with `--harden` are removed only by `uninstall` or `--unharden`. They stay even if you install again without `--harden`. As an exception, if `env` in settings.json turns connectors on, running `--harden` again removes the `disableClaudeAiConnectors` it added before.
- `--harden` and `--unharden` change only settings, so they are refused together with `--no-settings`. `uninstall` removes the `--harden` keys too, so it is refused together with `--unharden`.
- `--purge` must remove both the background service and the settings, so it is refused together with `--no-service` (`--no-launchd`), `--no-settings`, `--unharden` or `--dev`. If install records of another profile (`CLAUDE_CONFIG_DIR`) remain, it changes nothing, since that profile shares the vault file and the install records folder, and it shows the command to remove that profile first.
- If claude.ai connectors are not turned off when the install finishes (settings.json has no `disableClaudeAiConnectors: true`, and there is no `ENABLE_CLAUDEAI_MCP_SERVERS=false` in `env` of settings.json, or, if it is not set there, in the shell environment), the install prints a one-line recommendation saying that connector results pass through Anthropic's relay as original text before TrustButMask masks them. If `env` in settings.json already has another value, `--harden` does not change it and does not add `disableClaudeAiConnectors` either (and removes it if it added it before), so you are told to change that value to `"false"`. If you keep using connectors, you can ignore it.
  - This notice checks only the places the install script looks at. With `--no-settings`, it is not shown. The shell value is that of the shell that ran the install script, so if Claude Code started from an IDE or an app lacks that value, the notice does not show even though connectors are on. It does not look at the managed settings or a project's `.claude/settings*.json`, so the notice shows even when connectors are turned off there.
- For updating, see [Updating](#updating); for what changed, see [CHANGELOG.md (Korean)](../../CHANGELOG.md).

## Reporting a problem

Report with the **False positive** or **Bug** form of GitHub issues.

- Copy the **Diagnostic summary** from the dashboard's **Manage** tab and paste it. It holds only the version, the OS, request counts, counts by type and the diagnostics of blocked requests (types and positions), with no values, settings entries or API address ([stats dashboard (Korean)](../operations.md#통계-대시보드)).
- Check which commit you use with `git rev-parse --short HEAD` in the TrustButMask folder, and include it.
- Do not paste real values. To reproduce a problem, use fake values of a similar shape.
- If a value that should have been masked went out as is, report it as [SECURITY.md](../../SECURITY.md#english) describes instead of in a public issue.
