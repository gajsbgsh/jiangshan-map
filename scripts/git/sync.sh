#!/usr/bin/env bash
# 把 Gitee（origin）上的当前分支与标签镜像到 GitHub（backup）。
# 单向、只快进、不使用 force。任一步失败即中止。
#
# 用法：bash scripts/git/sync.sh [分支名]   # 默认 main

set -euo pipefail

BRANCH="${1:-main}"
cd "$(dirname "$0")/../.."

say() { printf '%s\n' "$*"; }
die() { printf '  x %s\n' "$*" >&2; exit 1; }

git remote get-url origin >/dev/null 2>&1 || die "未配置 origin（先跑 scripts/git/setup.sh）"
git remote get-url backup >/dev/null 2>&1 || die "未配置 backup（先跑 scripts/git/setup.sh）"

say "== 1. 工作区 =="
if [ -n "$(git status --porcelain)" ]; then
  git status --short | sed 's/^/  /'
  die "工作区不干净，先提交或 stash"
fi
say "  干净"

say ""
say "== 2. 本地是否有未推送提交 =="
git fetch --prune origin "$BRANCH" >/dev/null 2>&1 || die "无法从 origin 拉取 $BRANCH"
behind="$(git rev-list --count "origin/$BRANCH..HEAD")"
if [ "$behind" != "0" ]; then
  die "本地有 $behind 个提交未推送，先执行：git push origin HEAD"
fi
say "  无未推送提交"

say ""
say "== 3. 推送 $BRANCH 到 origin（Gitee） =="
git push origin "HEAD:refs/heads/$BRANCH" 2>&1 | tail -3 | sed 's/^/  /'

say ""
say "== 4. 镜像到 backup（GitHub） =="
git push backup "refs/remotes/origin/$BRANCH:refs/heads/$BRANCH" 2>&1 | tail -3 | sed 's/^/  /' || die "backup 推送失败（可能被拒绝，需人工确认是否分叉）"

say ""
say "== 5. 镜像标签 =="
tags="$(git tag --list)"
if [ -z "$tags" ]; then
  say "  无标签"
else
  git push backup --tags 2>&1 | tail -3 | sed 's/^/  /' || say "  ! 部分标签已存在或冲突，请用 verify.sh 核对"
fi

say ""
say "== 6. 一致性 =="
a="$(git ls-remote origin "refs/heads/$BRANCH" | awk '{print $1}')"
b="$(git ls-remote backup "refs/heads/$BRANCH" | awk '{print $1}')"
say "  Gitee  $a"
say "  GitHub $b"
if [ -z "$a" ] || [ -z "$b" ]; then
  die "有一侧为空，请检查远程"
fi
if [ "$a" != "$b" ]; then
  die "两侧 HEAD 不一致，请运行 bash scripts/git/verify.sh 排查"
fi
say "  一致 ✓"
