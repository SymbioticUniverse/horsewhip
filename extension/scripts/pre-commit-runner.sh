#!/bin/sh
# horsewhip pre-commit runner — self-finds Node (git hooks have minimal PATH).
# HOOK_RUNNER_VERSION=3
set -eu

ROOT="${1:-$(git rev-parse --show-toplevel)}"
GUARD="$ROOT/.horsewhip/hooks/pre-commit-guard.mjs"
HINT="$ROOT/.horsewhip/hooks/node.path"

node_major() {
  ver="$("$1" -v 2>/dev/null)" || return 1
  ver=${ver#v}
  echo "$ver" | cut -d. -f1
}

try_node() {
  candidate="$1"
  electron="${2:-0}"
  [ -n "$candidate" ] || return 1
  [ -f "$candidate" ] || return 1
  if [ "$electron" = "1" ]; then
    export ELECTRON_RUN_AS_NODE=1
  else
    unset ELECTRON_RUN_AS_NODE 2>/dev/null || true
  fi
  major="$(node_major "$candidate")"
  [ -n "$major" ] && [ "$major" -ge 18 ] 2>/dev/null
}

run_with() {
  candidate="$1"
  electron="${2:-0}"
  if [ "$electron" = "1" ]; then
    export ELECTRON_RUN_AS_NODE=1
  fi
  exec "$candidate" "$GUARD" "$ROOT"
}

find_node() {
  if [ -f "$HINT" ]; then
    hint_node=$(sed -n '1p' "$HINT" | tr -d '\r')
    hint_electron=$(grep -E '^electron-as-node=1' "$HINT" 2>/dev/null || true)
    electron_flag=0
    [ -n "$hint_electron" ] && electron_flag=1
    if try_node "$hint_node" "$electron_flag"; then
      run_with "$hint_node" "$electron_flag"
    fi
  fi

  if [ -n "${HORSEWHIP_NODE:-}" ] && try_node "$HORSEWHIP_NODE" 0; then
    run_with "$HORSEWHIP_NODE" 0
  fi

  if command -v node >/dev/null 2>&1; then
    path_node=$(command -v node)
    if try_node "$path_node" 0; then
      run_with "$path_node" 0
    fi
  fi

  home="${HOME:-}"
  if [ -n "$home" ]; then
    for candidate in \
      "$home/.local/bin/node" \
      "$home/.volta/bin/node" \
      "$home/.asdf/shims/node" \
      "/opt/homebrew/bin/node" \
      "/usr/local/bin/node"; do
      if try_node "$candidate" 0; then
        run_with "$candidate" 0
      fi
    done

    if [ -s "$home/.nvm/nvm.sh" ]; then
      # shellcheck disable=SC1090
      . "$home/.nvm/nvm.sh" 2>/dev/null || true
      if command -v node >/dev/null 2>&1; then
        path_node=$(command -v node)
        if try_node "$path_node" 0; then
          run_with "$path_node" 0
        fi
      fi
    fi

    if command -v fnm >/dev/null 2>&1; then
      eval "$(fnm env 2>/dev/null)" || true
      if command -v node >/dev/null 2>&1; then
        path_node=$(command -v node)
        if try_node "$path_node" 0; then
          run_with "$path_node" 0
        fi
      fi
    fi
  fi

  for candidate in \
    "/Applications/Cursor.app/Contents/Resources/app/resources/helpers/node" \
    "/Applications/Visual Studio Code.app/Contents/Resources/app/resources/helpers/node"; do
    if try_node "$candidate" 1; then
      run_with "$candidate" 1
    fi
  done

  return 1
}

if [ ! -f "$GUARD" ]; then
  exit 0
fi

if find_node; then
  :
else
  echo "horsewhip: 未找到 Node.js 18+（git commit 守门需要 Node）" >&2
  echo "请安装 Node.js：https://nodejs.org" >&2
  echo "安装后无需其他配置；用 Cursor/VS Code 打开本项目一次即可自动更新守门脚本。" >&2
  exit 1
fi
