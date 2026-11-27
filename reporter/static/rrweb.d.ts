// The global the vendored rrweb UMD bundle defines (rrweb-2.2.2/rrweb.js);
// only the replayer API that static/replay.js uses.
declare namespace rrweb {
  interface RecordedEvent {
    type: number;
    timestamp: number;
    data?: unknown;
  }
  interface ReplayerConfig {
    root: Element;
    skipInactive: boolean;
    speed: number;
    showWarning: boolean;
    mouseTail:
      | false
      | { duration: number; lineWidth: number; strokeStyle: string };
  }
  class Replayer {
    constructor(events: RecordedEvent[], config: Partial<ReplayerConfig>);
    wrapper: HTMLDivElement;
    iframe: HTMLIFrameElement;
    on(event: string, handler: (payload: unknown) => void): this;
    setConfig(config: Partial<ReplayerConfig>): void;
    getMetaData(): { startTime: number; endTime: number; totalTime: number };
    getCurrentTime(): number;
    play(timeOffset?: number): void;
    pause(timeOffset?: number): void;
    destroy(): void;
  }
}
