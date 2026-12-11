#!/usr/bin/env bash
# 双远程接入：Gitee 为主（origin），GitHub 为备份（backup），上游只读（upstream）。
# 幂等：已存在的 remote 一律跳过；不修改任何全局 Git 配置。
#
# 用法：
#   export GITEE_URL="git@gitee.com:<你>/jiangshan-map.git"
#   export GITHUB_URL="git@github.com:<你>/jiangshan-map.git"
#   bash scripts/git/setup.sh

set -euo pipefail

GITEE_URL="${GITEE_URL:-}"
GITHUB_URL="${GITHUB_URL:-}"
UPSTREAM_URL="${UPSTREAM_URL:-https://github.com/DeanChensj/jiangshan-map.git}"

cd "$(dirname "$0")/../.."

say() { printf '%s\n' "$*"; }
warn() { printf '  ! %s\n' "$*"; }

say "== 1. 仓库 =="
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  say "  已是 Git 仓库：$(git rev-parse --show-toplevel)"
  if ! git rev-parse --verify HEAD >/dev/null 2>&1; then
    warn "尚无提交，后续 push 前需先 commit"
  fi
else
  git init -b main
  say "  已初始化（分支 main）"
fi

say ""
say "== 2. 远程 =="
add_remote() {
  local name="$1" url="$2"
  if [ -z "$url" ]; then
    warn "$name 未提供 URL，跳过"
    return
  fi
  if git remote get-url "$name" >/dev/null 2>&1; then
    say "  $name 已存在：$(git remote get-url "$name")（保持不变）"
  else
    git remote add "$name" "$url"
    say "  $name -> $url"
  fi
}

add_remote origin "$GITEE_URL"
add_remote backup "$GITHUB_URL"
add_remote upstream "$UPSTREAM_URL"
# 上游只读：把 push URL 指向一个无效值，避免误推
if git remote get-url upstream >/dev/null 2>&1; then
  git remote set-url --push upstream "DISABLED_READ_ONLY_UPSTREAM"
  say "  upstream push 已禁用（只读）"
fi

say ""
say "== 3. 仓库级策略（不影响全局） =="
git config --local push.default simple
git config --local fetch.prune true
git config --local pull.rebase true
git config --local core.quotepath false
if [ -d .githooks ]; then
  git config --local core.hooksPath .githooks
  say "  push.default=simple / fetch.prune=true / pull.rebase=true / core.quotepath=false"
  say "  core.hooksPath=.githooks（pre-push 校验指纹与产物）"
else
  say "  push.default=simple / fetch.prune=true / pull.rebase=true / core.quotepath=false"
fi

say ""
say "== 4. 身份（沿用已有，不代填） =="
name="$(git config --get user.name || true)"
email="$(git config --get user.email || true)"
if [ -n "$name" ] && [ -n "$email" ]; then
  say "  已有：$name <$email>"
else
  warn "未设置 user.name / user.email，请自行执行（不要用脚本代填）："
  warn "  git config --local user.name  \"你的名字\""
  warn "  git config --local user.email \"你的邮箱\""
fi

say ""
say "== 5. 当前远程 =="
git remote -v | sed 's/^/  /'

say ""
say "完成。日常流程："
say "  改完 -> node scripts/sync_version.js --check -> git commit -> git push origin HEAD"
say "  备份 -> bash scripts/git/sync.sh"
say "  校验 -> bash scripts/git/verify.sh"
