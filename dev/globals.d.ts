type SiteRules = Record<string, 'hide' | 'show'>;

type MatcherEntry = [string, boolean, boolean];

interface SyncState {
  scrollbarHidden: boolean;
  rules: SiteRules;
}

type IconSet = Record<16 | 32 | 48 | 128, string>;

interface ScrollHideConstantsApi {
  CSS_FILE: string;
  CSS_MARKER: string;
  DEFAULT_SYNC_STATE: SyncState;
  ICONS: { active: IconSet; inactive: IconSet };
  RESTRICTED_PROTOCOLS: string[];
  RESTRICTED_HOSTS: string[];
  RESTRICTED_PATHS: string[];
  OFF_ATTR: string;
  SCRIPT_ID: string;
  STYLE_ID: string;
}

interface PageInfo {
  label: string;
  host: string;
  restricted: boolean;
}

interface ScrollHideRulesApi {
  applyInFrame(
    defaultHide: boolean,
    matcher: MatcherEntry[],
    names: { offAttr: string; marker: string; legacyStyleId: string },
  ): { needsCss: boolean } | null;
  buildMatcher(rules: SiteRules): MatcherEntry[];
  describeUrl(url: string | undefined): PageInfo;
  domainToMatchPatterns(domain: string): string[];
  isRestrictedUrl(url: string | undefined): boolean;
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
  getSyncState(): Promise<SyncState>;
  migrateLegacySettings(): Promise<void>;
  normalizeSyncState(raw: unknown): SyncState;
  setSyncValue(value: Partial<SyncState>): Promise<void>;
}

interface ScrollHideI18nApi {
  applyI18n(root?: ParentNode): void;
  getMessage(key: string, substitutions?: string | string[]): string;
}

interface ScrollHideDomApi {
  getElement<T extends Element = HTMLElement>(id: string, type?: new () => T): T;
  revealPage(): void;
}

declare var ScrollHideConstants: ScrollHideConstantsApi;
declare var ScrollHideRules: ScrollHideRulesApi;
declare var ScrollHideStorage: ScrollHideStorageApi;
declare var ScrollHideI18n: ScrollHideI18nApi;
declare var ScrollHideDom: ScrollHideDomApi;
interface Cm6EditorView {
  state: { doc: { length: number; lines: number; toString(): string } };
  contentDOM: HTMLElement;
  hasFocus: boolean;
  destroy(): void;
  dispatch(spec: object): void;
  focus(): void;
}
declare var cm6: {
  createEditorView(
    options: {
      text: string;
      lineError?: boolean;
      oneDark?: boolean;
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
