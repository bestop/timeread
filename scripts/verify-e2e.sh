#!/bin/bash
# timeread 冒烟验证（安全版）：临时隔离数据库 → 起 dev server → 断言核心接口 200 → 清理。
#
# 用法：
#   bash scripts/verify-e2e.sh            # 默认端口 3100
#   PORT=3200 bash scripts/verify-e2e.sh  # 自定义端口（避开已占用的端口）
#
# 前置条件：
#   - 已在仓库根目录执行过 bun install（postinstall 会 prisma generate；
#     首次 generate 需联网下载 Prisma 引擎，离线环境请先在有网时装好依赖）。
#   - 本机有 curl。
#
# 安全说明：数据库指向 mktemp 临时目录，与仓库内 db/ 完全隔离；
# 不 pkill、不删除任何仓库文件；结束时只 kill 本脚本启动的进程并删临时目录。
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

PORT="${PORT:-3100}"
BASE="http://localhost:${PORT}"
TMPDIR_E2E="$(mktemp -d)"
LOG="${TMPDIR_E2E}/dev.log"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
  rm -rf "$TMPDIR_E2E"
}
trap cleanup EXIT INT TERM

if [ ! -x "node_modules/.bin/next" ]; then
  echo "FAIL: 未找到 node_modules/.bin/next，请先在仓库根目录执行 bun install" >&2
  exit 1
fi

echo "===== 1. 启动 dev server（端口 ${PORT}，临时数据库 ${TMPDIR_E2E}）====="
# 隔离环境：SQLite 指向临时目录；不继承生产相关变量，避免误连线上库
env -u POSTGRES_PRISMA_URL -u VERCEL -u ADMIN_TOKEN \
  DATABASE_URL="file:${TMPDIR_E2E}/e2e.db" \
  ./node_modules/.bin/next dev -p "$PORT" >"$LOG" 2>&1 &
SERVER_PID=$!

UP=0
for _ in $(seq 1 60); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "FAIL: dev server 进程已退出，日志尾部：" >&2
    tail -20 "$LOG" >&2
    exit 1
  fi
  if curl -s -m 2 -o /dev/null "${BASE}/"; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then
  echo "FAIL: dev server 60s 内未就绪，日志尾部：" >&2
  tail -20 "$LOG" >&2
  exit 1
fi
echo "server UP"

echo "===== 2. API 冒烟断言 ====="
FAIL=0
assert_200() {
  local path="$1"
  local code
  code="$(curl -s -m 30 -o /dev/null -w '%{http_code}' "${BASE}${path}")"
  if [ "$code" = "200" ]; then
    echo "OK   ${path} -> 200"
  else
    echo "FAIL ${path} -> ${code}（期望 200）" >&2
    FAIL=1
  fi
}

# quotes 首访触发冷启动播种；daily 触发当日日签合成落库
assert_200 "/api/quotes"
assert_200 "/api/daily"
assert_200 "/api/backgrounds"

if [ "$FAIL" != "0" ]; then
  echo "冒烟失败，dev 日志尾部：" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

echo "DONE: 冒烟通过"
