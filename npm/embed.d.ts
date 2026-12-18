// Browser side-effect module shipped as `phonebeam/embed.js` (and `phonebeam/embed`).
// Importing it registers <phone-beam> / <phone-bridge>; no /ai.js is fetched until
// `.createAI()` is called. For bundled/local copies pass an explicit `ws` attribute
// (or set `window.PHONEBEAM_WS`) because there is no remote script URL to derive.
import type { PhoneBeamAI, PhoneBeamAIConfig, PhoneBeamSnapshot } from './index';

export {};

declare global {
  interface Window {
    /** Default WebSocket URL used by <phone-beam> when the element has no `ws` attribute. */
    PHONEBEAM_WS?: string;
  }

  interface PhoneBeamStatus {
    ws: WebSocket | null;
    ready: boolean;
    state: string;
    decoded: number;
    frames: number;
    seq: number;
    rotation: number;
    fps: number;
    error: string | null;
  }

  interface PhoneBeamElement extends HTMLElement {
    readonly status: PhoneBeamStatus;
    readonly wsUrl: string | null;
    send(obj: unknown): void;
    key(name: string): void;
    tap(x: number, y: number): void;
    swipe(x1: number, y1: number, x2: number, y2: number, durationMs?: number): void;
    text(text: string): void;
    keyframe(): void;
    longPress(x: number, y: number, durationMs?: number): void;
    scroll(x: number, y: number, dx?: number, dy?: number): void;
    snapshot(opts?: { maxEdge?: number; quality?: number; gray?: boolean }): Promise<PhoneBeamSnapshot>;
    createAI(config: PhoneBeamAIConfig): Promise<PhoneBeamAI>;
  }

  interface HTMLElementTagNameMap {
    'phone-beam': PhoneBeamElement;
    'phone-bridge': PhoneBeamElement;
  }
}