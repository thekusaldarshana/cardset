import type { Browser } from 'playwright-core';

// ---------------------------------------------------------------- Color & Brand

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface RgbaColor extends RgbColor {
  readonly a: number;
}

export interface HslColor {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

export interface ColorCandidate {
  readonly c: RgbColor;
  readonly w: number;
  readonly src: string;
}

export type BrandMode = 'dark' | 'light';

export interface BrandOverride {
  accent?: string | undefined;
  bg?: string | undefined;
  fg?: string | undefined;
  font?: string | undefined;
  mode?: BrandMode | undefined;
}

export interface BrandChecks {
  readonly fgOnBg: number;
  readonly mutedOnBg: number;
  readonly accentTextOnBg: number;
  readonly onAccentOnAccent: number;
}

export interface Brand {
  readonly mode: BrandMode;
  readonly accent: string;
  readonly accentText: string;
  readonly onAccent: string;
  readonly bg: string;
  readonly fg: string;
  readonly muted: string;
  readonly surface: string;
  readonly line: string;
  readonly families: {
    readonly heading: string | null;
    readonly body: string | null;
  };
  readonly provenance: {
    readonly accent: string;
    readonly bg: string;
  };
  readonly checks: BrandChecks;
  readonly notes: string[];
}

export interface ResolvedFont {
  readonly stack: string;
  readonly css: string;
  readonly family: string;
  readonly source: string;
}

// ---------------------------------------------------------------- Extraction

export interface RepoRef {
  readonly owner: string;
  readonly name: string;
}

export interface RateLimitInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly authed: boolean;
}

export interface RepoLanguage {
  readonly name: string;
  readonly pct: number;
}

export interface RepoReleaseSummary {
  readonly tag: string;
  readonly at: string;
  readonly pre: boolean;
}

export interface RepoLatestRelease {
  readonly tag: string;
  readonly name: string | null;
  readonly body: string;
  readonly at: string;
}

export interface RepoCommitSummary {
  readonly msg: string;
  readonly at: string | undefined;
}

export interface RepoData {
  readonly kind: 'repo';
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly url: string;
  readonly description: string;
  readonly homepage: string;
  readonly topics: string[];
  readonly stars: number;
  readonly forks: number;
  readonly watchers: number;
  readonly issues: number;
  readonly private: boolean;
  readonly createdAt: string;
  readonly pushedAt: string;
  readonly license: string | null;
  readonly archived: boolean;
  readonly primaryLanguage: string | null;
  readonly languages: RepoLanguage[];
  readonly contributors: number | null;
  readonly commits: number | null;
  readonly weekly: number[] | null;
  readonly weeklyStarts: number[] | null;
  readonly weeklySource: 'commit_activity' | 'commits-api' | null;
  readonly releases: RepoReleaseSummary[];
  readonly avatar: string | null;
  readonly avatarColor: RgbColor | null;
  readonly avatarError: string | null;
  readonly release: RepoLatestRelease | null;
  readonly recentCommits: RepoCommitSummary[];
}

export interface ViewerInfo {
  readonly login: string;
  readonly name: string | null;
}

export interface ListedRepo {
  readonly fullName: string;
  readonly description: string;
  readonly private: boolean;
  readonly fork: boolean;
  readonly archived: boolean;
  readonly stars: number;
  readonly pushedAt: string | null;
}

export interface SiteIcon {
  readonly href: string;
  readonly rel: string;
  readonly sizes: string;
  readonly type: string;
}

export interface SitePageData {
  readonly title: string;
  readonly ogTitle: string;
  readonly ogDescription: string;
  readonly description: string;
  readonly siteName: string;
  readonly ogImage: string | null;
  readonly themeColor: string | null;
  readonly lang: string | null;
  readonly h1: string;
  readonly h2s: string[];
  readonly bodyBg: RgbaColor;
  readonly bodyFg: RgbaColor | null;
  readonly candidates: ColorCandidate[];
  readonly tokens: Record<string, string>;
  readonly headingFont: string;
  readonly bodyFont: string;
  readonly loadedFonts: string[];
  readonly icons: SiteIcon[];
  readonly finalUrl: string;
}

export interface SiteData extends SitePageData {
  readonly status: number;
  readonly requestedUrl: string;
  readonly screenshot: string;
  readonly iconData: string | null;
  readonly blockedRequests: number;
  readonly partial: boolean;
}

// ---------------------------------------------------------------- Templates & Packs

export interface CardDraft {
  readonly id: string;
  readonly left: string;
  readonly bodyHtml: string;
}

export interface CardSpec extends CardDraft {
  readonly page: number;
  readonly total: number;
}

export type PackKind = 'repo' | 'site' | 'wrapped';

export interface CardPack {
  readonly W: number;
  readonly H: number;
  readonly cards: CardSpec[];
  readonly link: string;
  readonly kind: PackKind;
  readonly shell: (card: CardSpec) => string;
}

export interface WrappedWeek {
  readonly n: number;
  readonly at: Date;
}

export interface WrappedStats {
  readonly year: number;
  readonly weeks: WrappedWeek[];
  readonly commits: number;
  readonly active: number;
  readonly streak: number;
  readonly peak: WrappedWeek;
  readonly releases: number;
  readonly lastRelease: string | null;
}

export interface WrappedCardPack extends CardPack {
  readonly kind: 'wrapped';
  readonly stats: WrappedStats;
}

// ---------------------------------------------------------------- Rendering & Media

export interface RenderItem {
  readonly id: string;
  readonly set?: string | undefined;
  readonly label?: string | undefined;
  readonly file: string;
  readonly w: number;
  readonly h: number;
  readonly html: string;
}

export interface RenderedItem {
  readonly id: string;
  readonly file: string;
  readonly w: number;
  readonly h: number;
  readonly issues: string[];
  readonly set?: string | undefined;
  readonly label?: string | undefined;
}

export interface ReelResult {
  readonly out: string;
  readonly transitions: string[];
  readonly seconds: number;
}

export interface CarouselVideoResult {
  readonly out: string;
  readonly seconds: number;
  readonly frames: number;
  readonly cards: number;
}

export interface VideoEntry {
  readonly file: string;
  readonly label: string;
  readonly tall?: boolean | undefined;
  readonly poster?: string | undefined;
}

export interface OutputFileEntry {
  readonly name: string;
  readonly bytes: number;
}

export interface ProjectLink {
  readonly label: string;
  readonly url: string;
}

// ---------------------------------------------------------------- Cloud

export type CloudFileKind = 'og' | 'reel' | 'carousel' | 'card';

export interface CloudManifestFile {
  readonly name: string;
  readonly kind: CloudFileKind;
  readonly bytes: number;
  readonly sha256: string;
}

export interface CloudManifest {
  readonly schema: 1;
  readonly cliVersion: string;
  readonly title: string;
  readonly description: string;
  readonly source: {
    readonly kind: 'repo' | 'site';
    readonly name: string;
    readonly url: string;
  };
  readonly brand: {
    readonly accent: string;
    readonly bg: string;
    readonly mode: BrandMode;
    readonly font: string;
    readonly fg: string;
    readonly muted: string;
    readonly line: string;
    readonly onAccent: string;
  };
  readonly links: ProjectLink[];
  readonly note?: string | undefined;
  readonly files: CloudManifestFile[];
}

export interface CloudRecord {
  readonly id: string;
  readonly url: string;
  readonly ogImage: string;
  readonly files: Record<string, unknown>;
  readonly api: string;
  readonly createdAt: string;
  /** Non-enumerable secret token; never serialized by JSON.stringify or object spread. */
  readonly deleteToken?: string;
  /** Transient non-fatal notes from upload (drained into meta.notes by generate()). */
  notes?: string[];
}

// ---------------------------------------------------------------- Engine

export type InputClassification =
  | { readonly type: 'repo'; readonly value: string }
  | { readonly type: 'site'; readonly value: string };

export type GenerateMode = 'pack' | 'wrapped' | 'all';
export type CloudOption = boolean | 'force';

export type StepId = 'browser' | 'repo' | 'site' | 'brand' | 'render' | 'reel' | 'carousel' | 'cloud';
export type StepPhase = 'start' | 'done' | 'fail' | 'progress';

export type StepCallback = (id: StepId, phase: StepPhase, detail?: unknown) => void;

export interface GenerateOptions {
  out: string;
  note?: string | undefined;
  brandOverride?: BrandOverride | undefined;
  allowLocal?: boolean | undefined;
  attribution?: boolean | undefined;
  baseUrl?: string | undefined;
  browser?: Browser | undefined;
  mode?: GenerateMode | undefined;
  reel?: boolean | undefined;
  carousel?: boolean | undefined;
  seed?: string | undefined;
  year?: number | undefined;
  share?: boolean | undefined;
  cloud?: CloudOption | undefined;
  cloudUrl?: string | undefined;
  onStep?: StepCallback | undefined;
}

export interface CardMetaEntry {
  readonly id: string;
  readonly set: string | undefined;
  readonly file: string;
  readonly w: number;
  readonly h: number;
}

export interface RepoSourceMeta {
  readonly repo: string;
  readonly stars: number;
  readonly forks: number;
  readonly contributors: number | null;
  readonly commits: number | null;
  readonly homepage: string | null;
  readonly weekly: number[] | null;
}

export interface SiteSourceMeta {
  readonly url: string;
  readonly status: number;
  readonly h1: string;
  readonly ogTitle: string;
}

export interface CardsetMeta {
  readonly input: string;
  readonly kind: PackKind;
  readonly link: string;
  readonly generatedAt: string;
  readonly brand: Brand;
  readonly font: {
    readonly family: string;
    readonly source: string;
  };
  readonly source: RepoSourceMeta | SiteSourceMeta;
  readonly note: string | undefined;
  readonly cards: CardMetaEntry[];
  readonly definitions:
    | {
        readonly commits: string;
        readonly weeklyCommits: string;
        readonly contributors: string;
      }
    | undefined;
  readonly reel: ReelResult | null;
  readonly carousel: CarouselVideoResult | null;
  readonly issues: string[];
  readonly notes: string[];
  readonly timingsMs: Record<string, number>;
  cloud?: CloudRecord | null;
}

export interface GenerateResult extends CardsetMeta {
  readonly outDir: string;
  readonly files: string[];
  readonly videos: string[];
  readonly page: string;
  readonly outputs: OutputFileEntry[];
}
