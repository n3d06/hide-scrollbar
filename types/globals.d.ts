// Types for the shared modules that attach themselves to globalThis
// (classic scripts, no bundler). `globalThis.X = ...` in each module is
// type-checked against these declarations, so they cannot drift apart.

type Theme = 'system' | 'light' | 'dark';

/** Domain ("example.com" or "*.example.com") -> whether scrollbars are hidden there */
type SiteRules = Record<string, 'hide' | 'show'>;

/** [ascii host, is wildcard, hide] */
type MatcherEntry = [string, boolean, boolean];

interface SyncState {
  /** Default for sites without a rule */
  scrollbarHidden: boolean;
  rules: SiteRules;
  theme: Theme;
}

type IconSet = Record<16 | 32 | 48 | 128, string>;

interface ScrollHideConstantsApi {
  BACKUP_FILENAME: string;
  CSS_FILE: string;
  CSS_MARKER: string;
  DEFAULT_SYNC_STATE: SyncState;
  ICONS: { active: IconSet; inactive: IconSet };
  RESTRICTED_PROTOCOLS: string[];
  RESTRICTED_HOSTS: string[];
  RESTRICTED_PATHS: string[];
  THEMES: Theme[];
  OFF_ATTR: string;
  SCRIPT_ID: string;
  STYLE_ID: string;
}

interface PageInfo {
  /** What the popup shows; '' when the URL can't be described */
  label: string;
  /** Hostname that can get a site rule; '' for browser pages, files, ... */
  host: string;
  restricted: boolean;
}

interface ScrollHideWhitelistApi {
  applyInFrame(
    defaultHide: boolean,
    matcher: MatcherEntry[],
    names: { offAttr: string; marker: string; legacyStyleId: string },
  ): boolean;
  buildMatcher(rules: SiteRules): MatcherEntry[];
  describeUrl(url: string | undefined): PageInfo;
  domainToMatchPatterns(domain: string): string[];
  isRestrictedUrl(url: string | undefined): boolean;
  matchingRule(hostnameOrUrl: string, rules: SiteRules): { key: string; hide: boolean } | null;
  normalizeRules(raw: unknown): SiteRules;
  parseRulesFile(text: string): SiteRules | null;
  resolveHide(hostnameOrUrl: string, rules: SiteRules, defaultHide: boolean): boolean;
  ruleKey(raw: unknown): string;
  rulesToScopes(rules: SiteRules, defaultHide: boolean): { matches: string[]; excludeMatches: string[] }[];
  sanitizeDomain(raw: unknown): string;
  serializeRules(rules: SiteRules): string;
  setSiteRule(rules: SiteRules, host: string, hide: boolean, defaultHide: boolean): SiteRules;
  shouldHideOn(url: string | undefined, state: Pick<SyncState, 'scrollbarHidden' | 'rules'>): boolean;
}

interface ScrollHideStorageApi {
  applyTheme(theme: string, target?: Pick<Element, 'setAttribute' | 'removeAttribute'>): void;
  getHideCount(): Promise<number>;
  getSyncState(): Promise<SyncState>;
  migrateLegacySettings(): Promise<void>;
  normalizeSyncState(raw: unknown): SyncState;
  parseBackup(data: unknown): Partial<SyncState> | null;
  setHideCount(count: number): Promise<void>;
  setSyncValue(value: Partial<SyncState>): Promise<void>;
}

interface ScrollHideI18nApi {
  applyI18n(root?: ParentNode): void;
  getMessage(key: string, substitutions?: string | string[]): string;
}

interface ScrollHideDomApi {
  getElement<T extends Element = HTMLElement>(id: string, type?: new () => T): T;
}

declare var ScrollHideConstants: ScrollHideConstantsApi;
declare var ScrollHideWhitelist: ScrollHideWhitelistApi;
declare var ScrollHideStorage: ScrollHideStorageApi;
declare var ScrollHideI18n: ScrollHideI18nApi;
declare var ScrollHideDom: ScrollHideDomApi;
