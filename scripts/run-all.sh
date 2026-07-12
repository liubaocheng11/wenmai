#!/usr/bin/env bash
# 一键启动 wenmai 全部本地服务（worker + web + 可选飞书 bridge）。
# 密钥只从环境变量读取，脚本不写死任何值。
#
# 用法：
#   export ANTHROPIC_API_KEY=sk-...                 # 必填（写作）
#   export WENMAI_FEISHU_APP_ID=cli_...             # 可选（飞书遥控）
#   export WENMAI_FEISHU_APP_SECRET=...             # 可选
#   export WENMAI_FEISHU_CHAT_ID=oc_...             # 可选（事件默认推送对话）
#   bash scripts/run-all.sh
#
# 停止：bash scripts/stop-all.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
RUN="$ROOT/.run"
mkdir -p "$RUN"

: "${WENMAI_DATA:=$ROOT/data}"
: "${WENMAI_PORT:=4319}"
: "${WEB_PORT:=3000}"
export WENMAI_DATA WENMAI_PORT

if [ -z "${ANTHROPIC_API_KEY:-}" ]; then
  echo "✗ 未设置 ANTHROPIC_API_KEY —— worker 启动即崩。请先 export ANTHROPIC_API_KEY=sk-..." >&2
  exit 1
fi

echo "▶ 构建全部包…"
npm run build --workspaces --if-present >"$RUN/build.log" 2>&1 || { echo "构建失败，见 $RUN/build.log" >&2; exit 1; }

start() { # name  cmd...
  local name="$1"; shift
  ( "$@" >"$RUN/$name.log" 2>&1 & echo $! >"$RUN/$name.pid" )
  echo "  ✓ $name (pid $(cat "$RUN/$name.pid"))  日志: .run/$name.log"
}

echo "▶ 启动 worker (:$WENMAI_PORT, 数据 $WENMAI_DATA)…"
start worker node "$ROOT/apps/worker/dist/main.js"
sleep 2

echo "▶ 启动 web 写作台 (:$WEB_PORT)…"
start web bash -c "cd '$ROOT/apps/web' && npx next start -p $WEB_PORT"

if [ -n "${WENMAI_FEISHU_APP_ID:-}" ] && [ -n "${WENMAI_FEISHU_APP_SECRET:-}" ]; then
  echo "▶ 启动飞书 bridge…"
  export WENMAI_WORKER_URL="http://localhost:$WENMAI_PORT"
  start feishu-bridge node "$ROOT/apps/feishu-bridge/dist/main.js"
else
  echo "○ 跳过飞书 bridge（未设 WENMAI_FEISHU_APP_ID/SECRET）"
fi

sleep 2
echo
echo "———— 状态 ————"
curl -s -m 3 "http://localhost:$WENMAI_PORT/status" >/dev/null 2>&1 && echo "worker: http://localhost:$WENMAI_PORT  ✓" || echo "worker: 未响应，见 .run/worker.log"
echo "web:    http://localhost:$WEB_PORT"
[ -f "$RUN/feishu-bridge.pid" ] && echo "feishu: 已连接（见 .run/feishu-bridge.log）"
echo "停止：bash scripts/stop-all.sh"
