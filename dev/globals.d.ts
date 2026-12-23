type SiteRules = Record<string, 'hide' | 'show'>;

interface SyncState {
  scrollbarHidden: boolean;
  rules: SiteRules;
}

type IconSet = Record<16 | 32 | 48 | 128, string>;

type BrowserName = 'chrome' | 'edge' | 'firefox';

interface ScrollHideConstantsApi {
  CSS: string;
  DEFAULT_SYNC_STATE: SyncState;
  ICONS: { active: IconSet; inactive: IconSet };
  RESTRICTED_PROTOCOLS: string[];
  RESTRICTED_SITES: Record<BrowserName, string[]>;
  ENGINE_FILE: string;
  SCRIPT_ID: string;
}

interface PageInfo {
  label: string;
  host: string;
  restricted: boolean;
}

interface ScrollHideRulesApi {
  describeUrl(url: string | undefined): PageInfo;
  domainToMatchPatterns(domain: string): string[];
  isRestrictedUrl(url: string | undefined, browser?: BrowserName): boolean;
  matchingRule(hostnameOrUrl: string, rules: SiteRules): { key: string; hide: boolean } | null;
  normalizeRules(raw: unknown): SiteRules;
  parseRulesText(text: string): { rules: SiteRules; errors: { line: number; reason: 'format' | 'duplicate' }[] };
  resolveHide(hostnameOrUrl: string, rules: SiteRules, defaultHide: boolean): boolean;
  ruleKey(raw: unknown): string;
  rulesToScopes(rules: SiteRules, defaultHide: boolean): { matches: string[]; excludeMatches: string[] }[];
  rulesToText(rules: SiteRules): string;
  sanitizeDomain(raw: unknown): string;
  setSiteRule(rules: SiteRules, host: string, value: 'hide' | 'show' | null): SiteRules;
  shouldHideOn(url: string | undefined, state: Pick<SyncState, 'scrollbarHidden' | 'rules'>): boolean;
}

interface ScrollHideStorageApi {
  changesSettings(changes: Record<string, unknown>, area: string): boolean;
  getSyncState(): Promise<SyncState>;
  migrateLegacySettings(): Promise<void>;
  normalizeSyncState(raw: unknown): SyncState;
  setSyncValue(value: Partial<SyncState>): Promise<void>;
}

interface ScrollHideI18nApi {
  applyI18n(root?: ParentNode): void;
  getMessage(key: string, substitutions?: string | string[]): string;
}

interface ScrollHideHostnameApi {
  safePunycodeToUnicode(hostname: string): string;
}

interface ScrollHideRulesFileApi {
  dateNowToSensibleString(date?: Date): string;
  mergeNewLines(text: string, newText: string): string;
}

interface ScrollHideDomApi {
  getElement<T extends Element = HTMLElement>(id: string, type?: new () => T): T;
  revealPage(): void;
}

interface ScrollHideFrameApi {
  isCurrent(): boolean;
  stop(): void;
}

declare var ScrollHideFrame: ScrollHideFrameApi | undefined;
declare var ScrollHideConstants: ScrollHideConstantsApi;
declare var ScrollHideRules: ScrollHideRulesApi;
declare var ScrollHideStorage: ScrollHideStorageApi;
declare var ScrollHideI18n: ScrollHideI18nApi;
declare var ScrollHideDom: ScrollHideDomApi;
declare var ScrollHideRulesFile: ScrollHideRulesFileApi;
declare var ScrollHideHostname: ScrollHideHostnameApi;
interface Cm6EditorView {
  state: { doc: { length: number; lines: number; toString(): string } };
  contentDOM: HTMLElement;
  dispatch(spec: object): void;
  focus(): void;
}
declare var cm6: {
  createEditorView(
    options: {
      text: string;
      lineError?: boolean;
      placeholder?: string;
      saveListener?: (state: unknown) => void;
      updateListener?: (update: { docChanged: boolean }) => void;
    },
    parent: Element,
  ): Cm6EditorView;
  lineErrorAdd(view: Cm6EditorView, lines: number[]): void;
  lineErrorClear(view: Cm6EditorView, from: number, to: number): void;
  resetUndoRedo(view: Cm6EditorView): void;
};
declare var punycode: { toUnicode(input: string): string; toASCII(input: string): string };
