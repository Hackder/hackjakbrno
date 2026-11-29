#!/usr/bin/env bash
# Demo browser: Chrome for Testing with its own profile and the extension build
# from reporter/dist/extension/chrome-mv3, controllable over CDP on port 9333.
#   scripts/demo-chrome.sh          start it on http://localhost:5173/
#   scripts/demo-chrome.sh reload   re-read the build and refresh the localhost tabs
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ext="$repo/reporter/dist/extension/chrome-mv3"
port=9333
profile="$HOME/.cache/hackjakbrno-demo-chrome"
# Branded Chrome ignores --load-extension; Chrome for Testing (installed by agent-browser) honours it.
app="$(ls -d "$HOME"/.agent-browser/browsers/chrome-*/"Google Chrome for Testing.app" | sort -V | tail -1)"

running() { curl -sf "http://127.0.0.1:$port/json/version" >/dev/null; }

case "${1:-start}" in
start)
  if running; then
    echo "Demo Chrome already runs on port $port"
    exit 0
  fi
  mkdir -p "$profile"
  nohup "$app/Contents/MacOS/Google Chrome for Testing" \
    --user-data-dir="$profile" --remote-debugging-port="$port" \
    --load-extension="$ext" --no-first-run --no-default-browser-check \
    --window-position=0,0 --window-size=1920,1010 \
    http://localhost:5173/ >"$profile/chrome.log" 2>&1 &
  echo "Demo Chrome started, PID $!, port $port"
  ;;
reload)
  running || { echo "Demo Chrome is not running; start it with $0" >&2; exit 1; }
  # Extensions.loadUnpacked on an already loaded folder reloads that extension
  # (new worker, new content scripts), even when its service worker is idle.
  fnm exec --using=26.13.0 node --input-type=module - "$port" "$ext" <<'EOF'
const [port, path] = process.argv.slice(2);
const call = (url, method, params = {}) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onerror = () => reject(new Error(`CDP connection failed: ${url}`));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id !== 1) return;
      ws.close();
      msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result);
    };
  });
const http = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => r.json());

const { webSocketDebuggerUrl } = await http("/json/version");
const { id } = await call(webSocketDebuggerUrl, "Extensions.loadUnpacked", { path });
console.log(`Extension ${id} reloaded from ${path}`);
// Every localhost tab runs the content scripts, so each needs a refresh to get the new ones.
for (const tab of await http("/json/list")) {
  if (tab.type !== "page" || !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(tab.url)) continue;
  await call(tab.webSocketDebuggerUrl, "Page.reload");
  console.log(`Refreshed ${tab.url}`);
}
EOF
  ;;
*)
  echo "Usage: $0 [start|reload]" >&2
  exit 2
  ;;
esac
