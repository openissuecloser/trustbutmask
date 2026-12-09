// Shadow mode turned on and off while the proxy runs (the dashboard's 설정 tab, config "shadowMode"):
// the place of the ShadowWatch the proxy and the dashboard use (src/shadow-watch.ts). On, every
// hook goes to the ShadowWatch made by `make` (the models' processes, the candidates read from
// their file); off, there is none, and 모두 잊기 still deletes the candidates file left from when it
// was on. Requests do not change either way: shadow mode only reads what already went out.

import type { ShadowHooks, ShadowWatch } from './shadow-watch.ts';

export interface ShadowSlotOptions {
  /** A new ShadowWatch with its models (server.ts), reading the candidates file. */
  make: () => ShadowWatch;
  /** Whether turning it on can work: the model and the inspector's venv set up (npm run shadow-setup). */
  installed: () => boolean;
  /** Whether the second model (secrets and internal numbers) is set up: used from the next turning on. */
  second?: () => boolean;
  /** 모두 잊기 while off: the candidates file goes all the same. */
  forgetFile?: () => void;
  /** The candidates are kept in a file across off and on (not with a memory-only vault: then off forgets them). */
  keeps?: boolean;
  /** On at the start (config "shadowMode", or pinned). */
  on: boolean;
  /** On by TRUSTBUTMASK_SHADOW_MODEL (a developer's model folder): the page cannot turn it off. */
  pinned?: boolean;
  log?: (line: string) => void;
}

/** For the 설정 tab: whether it runs, can be turned on, and why the model cannot read when it does run. */
export interface ShadowSwitchState {
  on: boolean;
  pinned: boolean;
  installed: boolean;
  problem: string | null;
  keeps: boolean;
  /**
   * The second model: `used` reads now (or will from turning it on), `restart` set up after it was
   * turned on (read from the next turning on), `missing` not set up.
   */
  second: 'used' | 'restart' | 'missing';
}

export class ShadowSlot implements ShadowHooks {
  readonly #opts: ShadowSlotOptions;
  #watch: ShadowWatch | undefined;

  constructor(opts: ShadowSlotOptions) {
    this.#opts = opts;
    if (opts.on || opts.pinned) this.#watch = opts.make();
  }

  /** Whether shadow mode runs now. */
  active(): boolean {
    return this.#watch !== undefined;
  }

  /**
   * Turns it on or off (a settings save, after the file is written: proxy.ts saveConfig), at once
   * and without waiting: off writes the candidates and ends the models' processes before a later
   * on reads the file again. Pinned stays on.
   */
  set(on: boolean): void {
    if (this.#opts.pinned || on === this.active()) return;
    if (on) {
      this.#watch = this.#opts.make();
      return;
    }
    const w = this.#watch!;
    this.#watch = undefined;
    w.close();
    this.#opts.log?.(this.#opts.keeps ? '[shadow] AI 관찰 모드를 껐습니다. 후보는 남겨 두고, 다시 켜면 이어서 보입니다.' : '[shadow] AI 관찰 모드를 껐습니다. 값 기억이 메모리 전용이라 후보와 판정도 버렸습니다.');
  }

  state(): ShadowSwitchState {
    const w = this.#watch;
    return { on: w !== undefined, pinned: this.#opts.pinned === true, installed: w !== undefined || this.#installed(), problem: w?.problem() ?? null, keeps: this.#opts.keeps === true, second: w?.readsSecrets ? 'used' : !this.#secondSetUp() ? 'missing' : w ? 'restart' : 'used' };
  }

  #secondSetUp(): boolean {
    try {
      return this.#opts.second?.() === true;
    } catch {
      return false;
    }
  }

  #installed(): boolean {
    try {
      return this.#opts.installed();
    } catch {
      return false;
    }
  }

  // --- the hooks, to the ShadowWatch while on ---

  watch: ShadowWatch['watch'] = (items, allows, session) => this.#watch?.watch(items, allows, session);

  forgetAll(): void {
    if (this.#watch) this.#watch.forgetAll();
    else this.#opts.forgetFile?.();
  }

  prune: ShadowWatch['prune'] = (allows) => this.#watch?.prune(allows);
  candidates = (): ReturnType<ShadowWatch['candidates']> => this.#watch?.candidates() ?? [];
  idOf: ShadowWatch['idOf'] = (value) => this.#watch?.idOf(value) ?? '';
  byId: ShadowWatch['byId'] = (id) => this.#watch?.byId(id);
  judge: ShadowWatch['judge'] = (value, verdict) => this.#watch?.judge(value, verdict) ?? false;
  masked: ShadowWatch['masked'] = (value) => this.#watch?.masked(value);
  tally: ShadowWatch['tally'] = (kind) => this.#watch?.tally(kind) ?? {};
  problem = (): string | undefined => this.#watch?.problem();
  get stats(): ShadowWatch['stats'] | undefined {
    return this.#watch?.stats;
  }
}
