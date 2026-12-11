# 版本控制规范 · Gitee 主仓 + GitHub 备份

> 适用范围：本项目及其衍生部署。**不修改任何全局 Git 配置**（`~/.gitconfig`、`--system`），
> 只在仓库级 `.git/config` 内建立远程与策略。以下命令均可直接复制执行。

## 0. 前置说明

本地未检测到既有的 Gitee remote / SSH key / 凭据记录，因此本规范按「从零接入、但不覆盖已有配置」编写：

- 已有 `origin` 或 `backup` 时，脚本只校验、不覆盖；
- 需要你自己填 Gitee 用户名（见下方 `GITEE_URL`）；
- `user.name` / `user.email` 若已存在则沿用，缺失时脚本只提示、不代填。

仓库关系：

| 远程名 | 位置 | 角色 | 可写 |
|---|---|---|---|
| `origin` | Gitee | **主仓**，日常提交与发布 | 是 |
| `backup` | GitHub（你的 fork） | 备份镜像，只做同步 | 是 |
| `upstream` | `DeanChensj/jiangshan-map` | 上游源，只 fetch 合入 | 否 |

> 若你是从上游 fork 而来，GitHub 侧既是 `backup` 又承担 PR 来源。建议：Gitee 写日常提交，GitHub 只镜像同一批 commit，不要在两边各自提交。

## 1. 一次性接入

```bash
cd /path/to/jiangshan-map

export GITEE_URL="git@gitee.com:<你的账号>/jiangshan-map.git"
export GITHUB_URL="git@github.com:<你的账号>/jiangshan-map.git"

bash scripts/git/setup.sh
```

`setup.sh` 的行为（幂等）：

1. 无 `.git` 则 `git init -b main`；
2. 按上表添加 `origin` / `backup` / `upstream`，**已存在的 remote 一律跳过并打印现状**；
3. 设置仓库级 `push.default=simple`、`fetch.prune=true`、`pull.rebase=true`；
4. 不触碰 `user.*`，不改全局配置；
5. 最后打印 `git remote -v` 供核对。

SSH 未配置时用 HTTPS，并在 Gitee 个人设置里生成私人令牌作密码：

```bash
export GITEE_URL="https://<你的账号>@gitee.com/<你的账号>/jiangshan-map.git"
```

## 2. 提交命名规则

采用 **Conventional Commits**，`type` 用英文，描述用中文，一条提交只做一件事：

```
<type>(<scope>): <简述>

<正文：为什么改、影响面、验证方式>
```

`type` 取值（只允许下列）：

| type | 用途 |
|---|---|
| `feat` | 新增功能或数据 |
| `fix` | 修缺陷 |
| `data` | 诗词/地理数据增删改（含核订表） |
| `docs` | 文档 |
| `style` | 样式与排版，不改逻辑 |
| `refactor` | 重构，不改行为 |
| `perf` | 性能 |
| `test` | 测试与校验脚本 |
| `build` | 构建产物、依赖、版本指纹 |
| `chore` | 杂项 |

`scope` 建议值：`poetry`（诗库）、`atlas`（地图）、`search`、`chronology`（核订表）、`git`、`docs`。

示例：

```
feat(poetry): 检索支持诗句与名句命中，结果行标注编年
fix(chronology): 登高系年由 766 改为 767，附《杜诗详注》依据
data(chronology): 补入苏轼密州二首，标 circa 待复核
docs(poetry): 补性能测量与优化建议
```

硬性要求：

- 标题不超过 72 个字符，不以句号结尾；
- 正文必须写清**依据或验证方式**（数据类改动尤其要写出处）；
- 禁止 `update`、`修改`、`fix bug` 这类无信息量标题；
- 一次提交不混装无关改动（例如不要把数据核订和 CSS 调整放进同一条）。

## 3. 日常提交流程

```bash
# 1) 同步上游（只读）
git fetch upstream
git rebase upstream/main        # 或 git merge，二选一后在仓库内固定下来

# 2) 改完先自检
node scripts/sync_version.js --check      # 资源指纹
node scripts/build_poetry.js --check      # 数据产物是否落后
node scripts/validate_atlas.js --fast     # 地图侧未被破坏

# 3) 提交
git add -A
git commit                        # 按第 2 节格式写

# 4) 推主仓
git push origin HEAD
```

**禁止**：`git push --force`（除非是自己刚推错且无他人拉取，且先 `--force-with-lease`）；
禁止跳过钩子（`--no-verify`）；禁止把 `data/poetry/*.json` 与生成物 `js/poetry_*.js` 的版本改乱后一起提交——先跑 `build_poetry`，再跑 `sync_version`。

## 4. 同步备份到 GitHub

一条命令即可（推 Gitee → 镜像 GitHub → 双远程校验）：

```bash
bash scripts/git/publish.sh
```

也可以分步跑：

```bash
git push origin HEAD --tags
bash scripts/git/sync.sh
bash scripts/git/verify.sh
```

**推荐只用 `publish.sh`**：它保证「推完就镜像、镜像完就校验」，
不会出现「Gitee 已经是新提交、GitHub 还停在上一版」这种半截状态。

另外仓库启用了 `.githooks/pre-push`（`core.hooksPath=.githooks`）：
推送前自动校验资源指纹与四个构建产物，落后就阻止推送。它防的是
「代码改了、`index.html` 还指着旧文件」这类只在线上才暴露的问题。

流程与约束：

1. 先 `git fetch --prune origin`，确认本地无未推送提交（有则中止）；
2. 推 `origin` 的 `main` 与当前 tag；
3. 镜像到 `backup`：`git push backup refs/remotes/origin/main:refs/heads/main --tags`；
4. 拉回两边 HEAD，比对 SHA；不一致则退出码非零并打印差异；
5. 全流程只读远端引用 + 快进推送，**不做 force**。

约定：**只允许从 Gitee 向 GitHub 单向流动**。不要在 GitHub 网页上直接改文件，否则下次同步会被覆盖或产生分叉。

## 5. 版本一致性校验

```bash
bash scripts/git/verify.sh
```

检查项（任一不通过即退出非零）：

| 检查 | 判据 |
|---|---|
| 工作区干净 | `git status --porcelain` 为空 |
| 与上游无冲突标记 | 无未合并路径 |
| Gitee 与 GitHub 的 `main` 同 SHA | `git ls-remote` 两边比对 |
| 两边 tag 集合一致 | 标签名单差集为空 |
| 资源指纹一致 | `node scripts/sync_version.js --check` |
| 数据产物不落后 | `node scripts/build_poetry.js --check` |
| 版本号一致 | `VERSION.json` 的 version 与最新 tag 匹配 |

建议放进提交前钩子或 CI；本地至少每次发布前跑一次。

## 6. 版本号与发布

- 语义化版本 `MAJOR.MINOR.PATCH`；
- `feat` → MINOR，`fix`/`data`/`docs` → PATCH，破坏性变更（如存档结构、字段重排）→ MAJOR；
- 发布时同步三处：`VERSION.json` 的 `version`、`CHANGELOG.md` 的新条目、`git tag -a vX.Y.Z`；
- 数据类发布在 tag 附注里写明**数据版本**（`chronology.json` 的 `updated` 字段与条目数）。

```bash
git tag -a v2.2.0 -m "诗库核订 23 首；检索支持名句；Gitee 主仓接入"
git push origin v2.2.0
bash scripts/git/sync.sh          # 备份仓同步 tag
```

## 7. 变更记录

`CHANGELOG.md` 按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 维护，只记面向使用者与数据的变化：

```markdown
## [2.2.0] - 2026-12-04
### 新增
- 检索支持诗句、名句命中，结果行标注编年（`feat(poetry)`）
### 数据
- 核订 23 首系年，4 处更正（登高 766→767 等），依据见 `data/poetry/chronology.json`
### 修复
- 依据摘要行默认可见（此前折叠导致误以为移除）
```

规则：每次发布追加一节，不修改历史节；未发布的改动放 `## [未发布]`。

## 8. 可追溯要求

每条数据改动必须能回答「谁、何时、依据什么、影响哪些条目」：

1. **依据落到文件**：诗词系年改动必须同时更新 `data/poetry/chronology.json` 的 `basis` 与 `src`；
2. **提交与数据对齐**：`data(chronology)` 类提交在正文列出受影响诗题；
3. **生成物可复现**：`js/poetry_index.js`、`js/poetry_lines.js` 由 `build_poetry.js` 生成，禁止手改；
4. **指纹不可跳**：改动 `js/`、`css/` 后必须 `sync_version`，否则缓存失效无法排查；
5. **回滚路径**：任一发布 tag 可 `git checkout vX.Y.Z` 完整还原（数据与产物同版本）。

## 9. 禁止事项

- 不提交 `data/user/`（个人存档）、`dist/`、`backups/`、`node_modules/`；
- 不提交 `sources/`（数据源缓存，153MB）；
- 不在 Gitee 与 GitHub 两边各自提交后再试图合并；
- 不用 `git commit --amend` 修改已推送的提交；
- 不给 `upstream` 配置写权限。
