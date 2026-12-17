import type { ChildProcess } from 'node:child_process';

export type PhonePlatform = 'android' | 'ios';

export interface PhoneBeamReady {
  event: 'ready';
  platform: PhonePlatform;
  id: string;
  device: string;
  port: number;
  /** Base demo page URL. */
  url: string;
  /** Picture-only URL (?embed=1) for iframe / <webview>; no header, footer or control bar. */
  embed: string;
  ws: string;
  health: string;
}

export interface PhoneBeamStartOptions {
  /** Explicit path to the native `phonebeam` binary. */
  exe?: string;
  /** adb serial (Android) or UDID (iOS). Defaults to the first available device. */
  serial?: string;
  /** Local HTTP/WS port, 0 = pick a free port. */
  port?: number;
  /** Android max long-edge pixels (0 = native). */
  maxSize?: number;
  /** Android video bit rate in bits/s. */
  bitRate?: number;
  /** Android max frame rate. */
  fps?: number;
  /** Open the standalone phone-shaped window (Chrome/Edge app mode). */
  window?: boolean;
  /** Open the demo page in the default browser. */
  open?: boolean;
  /** Mirror child stderr to the host console. */
  log?: boolean;
}

export interface PhoneBeamSession extends PhoneBeamReady {
  child: ChildProcess;
  stop(): void;
  onEnded(cb: (reason: string) => void): void;
  on(event: 'ended', cb: (reason: string) => void): void;
}

export interface PhoneDevice {
  platform: PhonePlatform;
  id: string;
  name: string;
  state: string;
  connection?: string;
}

// ---------------------------------------------------------------------------
// AI controller types (browser-side <phone-beam> el.createAI(config)).
// These are type-only declarations; npm/index.js runtime is unchanged.
// ---------------------------------------------------------------------------

/** Display-oriented snapshot returned by the element's `snapshot()` method. */
export interface PhoneBeamSnapshot {
  /** JPEG data URL (display orientation, rotation already applied). */
  dataUrl: string;
  /** Snapshot width in pixels. */
  width: number;
  /** Snapshot height in pixels. */
  height: number;
  /** Applied rotation in degrees (0/90/180/270). */
  rotation: number;
  /** Monotonic frame sequence number at capture time. */
  seq: number;
  /** 96px longest-edge grayscale thumbnail, when requested. */
  gray?: Uint8Array | null;
}

/** Planner provider configuration. */
export interface PhoneBeamAIPlannerConfig {
  /** Provider id, e.g. `openai-compatible`. */
  provider: string;
  /** Model API base URL. */
  baseUrl: string;
  /** API key (never written into logs, UI or error messages). */
  apiKey: string;
  /** Model name. */
  model: string;
  /** Sampling temperature. */
  temperature?: number;
  /** Max completion tokens. */
  maxTokens?: number;
  /** Optional compatible proxy URL; when set all model requests go through it. */
  proxyUrl?: string | null;
}

/** Locator (visual grounding) provider configuration. */
export interface PhoneBeamAILocatorConfig {
  /** `auto` | `manina` | `vision` (custom provider ids allowed). */
  provider: string;
  /** Manina Locate API endpoint and key. */
  manina: { url: string; apiKey: string };
  /** Vision-model fallback adapter. */
  vision: { baseUrl: string; apiKey: string; model: string };
  /** Locator request timeout in milliseconds. */
  timeoutMs?: number;
}

/** Decider (step_done / needs_replan) configuration. */
export interface PhoneBeamAIDeciderConfig {
  /** `heuristic` or a model provider id. */
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** Run safety / turn limits. */
export interface PhoneBeamAILimits {
  /** Max planning turns per run. */
  maxTurns: number;
  /** Total run timeout in seconds. */
  maxSeconds: number;
  /** Max commands emitted per turn. */
  maxCommandsPerTurn: number;
  /** Post-action wait for frame change, milliseconds. */
  waitAfterActionMs: number;
  /** Consecutive unchanged-frame turns before stopping. */
  maxConsecutiveNoChange: number;
}

/** Confirmation callback: return true to allow the action, false to deny. */
export type PhoneBeamAIConfirmHandler = (summary: string, cmd: unknown) => Promise<boolean> | boolean;

/** Full AI controller configuration passed to `createAI(config)`. */
export interface PhoneBeamAIConfig {
  planner: PhoneBeamAIPlannerConfig;
  locator: PhoneBeamAILocatorConfig;
  decider: PhoneBeamAIDeciderConfig;
  limits: PhoneBeamAILimits;
  /** Run mode: `dry-run` (no action), `confirm` (gate risky actions), `auto`. */
  mode: 'dry-run' | 'confirm' | 'auto';
  privacy?: {
    showFirstRunNotice: boolean;
    sendFullFrame: boolean;
  };
  /** Screenshot annotation mode sent to the model (default `none`). */
  annotate?: 'none' | 'grid' | 'som';
  /** Local per-device layout memory; off by default. */
  memory?: PhoneBeamAIMemoryConfig;
  /** Step debug artifact collection; off by default. */
  debugArtifacts?: PhoneBeamAIDebugArtifactsConfig;
  /** Optional confirm callback; missing callback means high-risk actions are denied by default. */
  onConfirm?: PhoneBeamAIConfirmHandler;
}

/** Local layout memory toggle (P2-B). */
export interface PhoneBeamAIMemoryConfig {
  enabled: boolean;
}

/** Step debug artifact collector toggle (P2-C). */
export interface PhoneBeamAIDebugArtifactsConfig {
  enabled: boolean;
}

/** Six-stage timing record for one dispatched action (metrics collector entry). */
export interface PhoneBeamAIActionMetrics {
  line: number | null;
  turn: number | null;
  cmd: string | null;
  source: string | null;
  verdict: string | null;
  observation: number | null;
  transport: number | null;
  inference: number | null;
  dispatch: number | null;
  app_response: number | null;
  feedback: number | null;
  total: number | null;
}

/** One executed step inside a run. */
export interface PhoneBeamAIStep {
  index: number;
  turn: number;
  /** Raw planner command line. */
  command: string;
  /** Resolved action verb, e.g. `tap`/`swipe`/`text`/`key`. */
  action: string;
  x?: number;
  y?: number;
  /** Locator / matching source, e.g. `ui-tree` | `vision` | `coordinate`. */
  source: string;
  verdict: string;
  /** Step outcome: ok / skipped / blocked / error. */
  status: 'ok' | 'skipped' | 'blocked' | 'error';
  message?: string;
  metrics?: PhoneBeamAIActionMetrics;
}

/** Result of a completed `run(goal)`. */
export interface PhoneBeamAIRunResult {
  /** True when the goal was reached without fatal error. */
  ok: boolean;
  /** True when the run was cancelled via `stop()`. */
  stopped: boolean;
  /** Terminal reason, e.g. `done` | `stopped` | `error` | `limit`. */
  reason: string;
  turns: number;
  steps: PhoneBeamAIStep[];
  metrics: PhoneBeamAIActionMetrics[];
  durationMs: number;
  error?: string | null;
}

/** Controller state machine state. */
export type PhoneBeamAIState =
  | 'idle' | 'planning' | 'acting' | 'waiting' | 'confirming' | 'done' | 'stopped' | 'error';

/**
 * AI controller returned by `<phone-beam>.createAI(config)`.
 * The engine module is loaded lazily from the server `/ai.js` entry.
 */
export interface PhoneBeamAI {
  /** Current controller state. */
  readonly state: PhoneBeamAIState;
  /** Reconfigure the controller at runtime. */
  configure(config: PhoneBeamAIConfig): void;
  /** Run one goal to completion. */
  run(goal: string, options?: { mode?: 'dry-run' | 'confirm' | 'auto' }): Promise<PhoneBeamAIRunResult>;
  /** Cancel the current run. */
  stop(): void;
  /** Locate a target by description; resolves to a normalized tap point or null. */
  findTap(description: string): Promise<{ x: number; y: number; source: string } | null>;
  /**
   * Subscribe to controller events.
   * @returns unsubscribe function
   */
  on(
    event: 'state' | 'step' | 'confirm' | 'error' | 'done',
    handler: (...args: unknown[]) => void,
  ): () => void;
  /** Collected action metrics (latest first-order record). */
  readonly metrics: PhoneBeamAIActionMetrics[];
  /** Export collected metrics as a JSON string. */
  exportMetrics(): string;
}

export function resolveExe(exe?: string): string;
export function startPhoneBeam(platform: PhonePlatform, options?: PhoneBeamStartOptions): Promise<PhoneBeamSession>;
export function listPhoneDevices(options?: { exe?: string }): Promise<{ devices: PhoneDevice[] }>;

/** @deprecated use startPhoneBeam */
export const startPhoneBridge: typeof startPhoneBeam;