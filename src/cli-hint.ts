// The commands the proxy's own messages name (its log, the dashboard, refusals sent to Claude Code):
// `trustbutmask <sub>` once the user has that command for this repo (scripts/launcher.mjs), else the
// npm script, run in the TrustButMask folder.
//
// Off until a process turns it on: server.ts with launcherRuns (the command is ours and runs this
// repo), so tests and other callers see the npm form whatever this machine has installed. Not
// launcher.mjs hint() there: that checks PATH, and the service's PATH lacks ~/.local/bin, which would
// give the full path (the login name on the page); the bare name is what install told the user to use
// (its 명령 line warns when the folder is not on PATH). Checked at each message, not once at start:
// a rerun of install writes or moves the command while the proxy runs. The setup scripts, which run
// in the user's shell, turn it on with what hint() gave them (src/sandbox.ts's messages then match).

let base: () => string | false = () => false;

/** The command to name instead of `npm run` while `f` gives one (`trustbutmask`, or its full path), else false. */
export function useCliAs(f: () => string | false): void {
  base = f;
}

function current(): string | false {
  try {
    return base();
  } catch {
    return false;
  }
}

/** Whether messages name the trustbutmask command now: false when the check throws. */
export function cliReady(): boolean {
  return current() !== false;
}

/** `trustbutmask <sub> <args>`, or `npm run <sub> -- <args>` (npm needs `--` before the options). */
export function cliCommand(sub: string, args = ''): string {
  const cli = current();
  return cli ? `${cli} ${sub}${args ? ` ${args}` : ''}` : `npm run ${sub}${args ? ` -- ${args}` : ''}`;
}
