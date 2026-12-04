#!/usr/bin/env bash
# 版本一致性校验：工作区 / 远程同步 / 标签 / 资源指纹 / 数据产物 / 版本号。
# 任一不通过即退出非零。发布前必跑。
#
# 用法：bash scripts/git/verify.sh [分支名]

set -uo pipefail

BRANCH="${1:-main}"
cd "$(dirname "$0")/../.."

FAIL=0
ok()   { printf '  ✓ %s\n' "$*"; }
bad()  { printf '  ✗ %s\n' "$*"; FAIL=$((FAIL+1)); }
skip() { printf '  – %s\n' "$*"; }

IS_REPO=0
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then IS_REPO=1; fi

echo "== 1. 仓库与工作区 =="
if [ "$IS_REPO" -eq 0 ]; then
  skip "当前目录不是 Git 仓库（先跑 bash scripts/git/setup.sh）"
else
  if [ -z "$(git status --porcelain)" ]; then ok "无未提交改动"
  else git status --short | sed 's/^/    /'; bad "存在未提交改动"; fi
  if git ls-files -u | grep -q .; then bad "存在冲突未解决"; else ok "无冲突"; fi
fi

echo ""
echo "== 2. 远程同步 =="
if [ "$IS_REPO" -eq 1 ] && git remote get-url origin >/dev/null 2>&1; then
  a="$(git ls-remote origin "refs/heads/$BRANCH" 2>/dev/null | awk '{print $1}')"
  h="$(git rev-parse HEAD 2>/dev/null)"
  if [ -z "$a" ]; then
    bad "origin 不可达或缺少 $BRANCH 分支"
  elif [ "$a" = "$h" ]; then
    ok "origin/$BRANCH 与本地 HEAD 一致（${a:0:8}）"
  else
    bad "本地 HEAD ${h:0:8} 与 origin/$BRANCH ${a:0:8} 不一致，需要 push"
  fi

  if git remote get-url backup >/dev/null 2>&1; then
    b="$(git ls-remote backup "refs/heads/$BRANCH" 2>/dev/null | awk '{print $1}')"
    if [ -z "$b" ]; then
      bad "backup 不可达或缺少 $BRANCH 分支"
    elif [ "$a" = "$b" ]; then
      ok "Gitee 与 GitHub 同 SHA（${a:0:8}）"
    else
      bad "双远程不一致：Gitee ${a:0:8} / GitHub ${b:0:8}，运行 scripts/git/sync.sh"
    fi

    echo ""
    echo "== 3. 标签集合 =="
    ta="$(git ls-remote --tags origin 2>/dev/null | awk '{print $2}' | sed 's|\^.*||' | sort -u)"
    tb="$(git ls-remote --tags backup 2>/dev/null | awk '{print $2}' | sed 's|\^.*||' | sort -u)"
    if [ "$ta" = "$tb" ]; then
      n="$(printf '%s' "$ta" | grep -c . || true)"
      ok "标签一致（${n:-0} 个）"
    else
      bad "标签不一致"
      diff <(printf '%s\n' "$ta") <(printf '%s\n' "$tb") 2>/dev/null | sed 's/^/    /' | head -10
    fi
  else
    skip "未配置 backup（GitHub），跳过镜像比对"
  fi
else
  skip "未配置 origin 或非 Git 仓库，跳过远程校验"
fi

echo ""
echo "== 4. 资源指纹 =="
if node scripts/sync_version.js --check >/tmp/_v.out 2>&1; then
  ok "index.html 指纹与文件一致"
else
  sed 's/^/    /' /tmp/_v.out | tail -5
  bad "指纹不一致，执行 node scripts/sync_version.js"
fi

echo ""
echo "== 5. 数据产物 =="
if node scripts/build_poetry.js --check >/tmp/_b.out 2>&1; then
  ok "诗库产物不落后于源数据"
else
  sed 's/^/    /' /tmp/_b.out | tail -4
  bad "产物落后，执行 node scripts/build_poetry.js"
fi

if [ -f data/poetry/chronology.json ]; then
  if node -e 'const j=require("./data/poetry/chronology.json");const bad=(j.entries||[]).filter(e=>!e.basis||!e.conf);if(bad.length){console.error(bad.map(e=>e.title).join("、"));process.exit(1)}' 2>/tmp/_c.out; then
    ok "核订表每条都有 conf 与 basis"
  else
    printf '    缺依据：%s\n' "$(cat /tmp/_c.out)"
    bad "核订表存在无依据条目"
  fi
fi

echo ""
echo "== 6. 版本号与最新标签 =="
if [ -f VERSION.json ]; then
  ver="$(node -e 'console.log(require("./VERSION.json").version||"")' 2>/dev/null)"
  latest="$(git tag --list 'v*' --sort=-v:refname 2>/dev/null | head -1)"
  if [ -z "$latest" ]; then
    skip "尚无 v* 标签（VERSION.json=$ver）"
  elif [ "v$ver" = "$latest" ]; then
    ok "VERSION.json=$ver 与最新标签 $latest 一致"
  else
    bad "VERSION.json=$ver 与最新标签 $latest 不一致"
  fi
else
  skip "无 VERSION.json"
fi

echo ""
if [ "$FAIL" -eq 0 ]; then echo "全部通过 ✓"; else echo "失败 $FAIL 项 ✗"; exit 1; fi
