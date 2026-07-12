#!/usr/bin/env bash
# 停止 run-all.sh 起的全部服务。
set -uo pipefail
cd "$(dirname "$0")/.."
RUN="$(pwd)/.run"
for name in worker web feishu-bridge; do
  pid_file="$RUN/$name.pid"
  if [ -f "$pid_file" ]; then
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null && echo "✓ 停止 $name (pid $pid)"
    fi
    rm -f "$pid_file"
  fi
done
# 兜底：按特征清理
pkill -f "apps/worker/dist/main.js" 2>/dev/null || true
pkill -f "apps/feishu-bridge/dist/main.js" 2>/dev/null || true
pkill -f "next start" 2>/dev/null || true
echo "done"
