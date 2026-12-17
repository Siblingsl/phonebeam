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

export function resolveExe(exe?: string): string;
export function startPhoneBeam(platform: PhonePlatform, options?: PhoneBeamStartOptions): Promise<PhoneBeamSession>;
export function listPhoneDevices(options?: { exe?: string }): Promise<{ devices: PhoneDevice[] }>;

/** @deprecated use startPhoneBeam */
export const startPhoneBridge: typeof startPhoneBeam;