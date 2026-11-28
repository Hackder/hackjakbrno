#!/usr/bin/env bash
# One-command project setup: fnm, the pinned Node and pnpm, dependencies.
# Safe to rerun; every step is skipped when already done.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

fnm_installed=false

# 1. fnm (official installer; it also adds fnm to the shell profile)
if command -v fnm >/dev/null; then
  echo "==> fnm already installed"
else
  echo "==> Installing fnm"
  flags=()
  # On macOS the installer uses Homebrew; without it, download the binary.
  if [[ "$(uname -s)" == Darwin ]] && ! command -v brew >/dev/null; then
    flags+=(--force-install)
  fi
  curl -fsSL https://fnm.vercel.app/install | bash -s -- ${flags[@]+"${flags[@]}"}
  fnm_installed=true
  # Same install dirs the installer picks (Homebrew's is already on PATH).
  PATH="$HOME/.fnm:${XDG_DATA_HOME:-$HOME/.local/share}/fnm:$HOME/Library/Application Support/fnm:$PATH"
  command -v fnm >/dev/null || { echo "fnm not found after install" >&2; exit 1; }
fi
eval "$(fnm env --shell bash)"

# 2. Node from .node-version
node_version="$(tr -d '[:space:]' < .node-version)"
echo "==> Node $node_version"
fnm use --install-if-missing "$node_version"
hash -r

# 3. pnpm pinned by packageManager in package.json
pnpm_version="$(node -p 'require("./package.json").packageManager.split("@")[1]')"
# Next to node, where `npm install -g` puts it (`npm prefix -g` output can be redacted).
pnpm_bin="$(node -p 'path.join(path.dirname(process.execPath), "pnpm")')"
if [[ -x "$pnpm_bin" ]] && [[ "$("$pnpm_bin" --version)" == "$pnpm_version" ]]; then
  echo "==> pnpm $pnpm_version already installed"
else
  echo "==> Installing pnpm $pnpm_version"
  npm install -g "pnpm@$pnpm_version"
fi

# 4. Dependencies
echo "==> pnpm install"
"$pnpm_bin" install

cat <<NEXT

Done. Next steps:
  pnpm --filter @hack/chameleon dev   # NIS mock: http://localhost:5173 (faults: /admin.html)
  pnpm --filter @hack/reporter dev    # IT portal: http://127.0.0.1:5190 + extension build
  pnpm --filter @hack/alvao dev       # fake ALVAO helpdesk: http://localhost:5191
NEXT
if [[ "$fnm_installed" == true ]]; then
  echo "fnm was just installed: open a new terminal so your shell picks it up."
fi
echo "If your default Node is not $node_version, run: fnm use"
