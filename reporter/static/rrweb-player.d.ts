// The global the vendored rrweb-player UMD bundle defines
// (rrweb-player-2.2.2/rrweb-player.js); only what static/script.js uses.
declare class rrwebPlayer {
  constructor(options: {
    target: Element;
    props: {
      events: unknown[];
      width: number;
      height: number;
      autoPlay: boolean;
      showController: boolean;
    };
  });
  $destroy(): void;
}
