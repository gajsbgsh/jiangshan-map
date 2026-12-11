#!/usr/bin/env bash
# 一条命令推完三件事：Gitee → GitHub 镜像 → 双远程校验。
# 这是本仓推荐的推送入口。直接 git push origin 不会报错，但 GitHub 会落后，
# 下次 verify.sh 就会红——所以统一走这里。
#
# 用法：
#   bash scripts/git/publish.sh
#
# 前置：工作区干净（先 commit），标签已打好（git tag -a vX.Y.Z）。

set -uo pipefail
BRANCH="main"
cd "$(dirname "$0")/../.."

say()  { printf '%s\n' "$*"; }
die()  { printf '  x %s\n' "$*" >&2; exit 1; }

if [ -n "$(git status --porcelain)" ]; then
  git status --short | sed 's/^/  /'
  die "工作区不干净，先提交"
fi
say "== 0. 工作区干净 =="

say ""
say "== 1. 推送 Gitee（origin，含标签） =="
if ! git push origin "HEAD:refs/heads/$BRANCH" --tags 2>&1 | sed 's/^/  /'; then
  die "推送 origin 失败"
fi

say ""
say "== 2. 镜像 GitHub（backup） =="
if ! bash scripts/git/sync.sh "$BRANCH"; then
  die "镜像失败"
fi

say ""
say "== 3. 双远程校验 =="
if ! bash scripts/git/verify.sh "$BRANCH"; then
  die "校验未通过（见上）"
fi

say ""
say "发布完成 ✓"
