# 本仓库说明 · 江山时序（诗词模块衍生版）

> **这是第三方衍生项目，不是官方站点。** 上游为 [DeanChensj/jiangshan-map](https://github.com/DeanChensj/jiangshan-map)
> （GPL-3.0），官方站点是 https://deanchen.me/jiangshan-map/ 。本仓库在上游基础上接入了古典诗词模块，
> 保留指向上游的链接，未以官方身份发布。

## 与上游的差别

上游是一幅可拖动时间轴的中国历史交互舆图，强在「时间 × 空间 × 人物」。本仓库在同一套地图上加了一层「诗」：

| 能力 | 说明 |
|---|---|
| 诗库检索 | 检索框可直接搜诗题、诗句、诗人、名句，结果并入既有的地名/人物/年号结果 |
| 诗文卡 | 右上展开，按句读分行；有核定年月的显示 `767 年 · 夔州`，点地名跳那年那地 |
| 诗人联动 | 诗人在人物档案中有精确对应时，提供「追随行迹」「此人全部作品」 |
| 系年核订 | 24 条人工核定系年，每条带依据；23 首之外的未核定诗明标「创作时地待考」 |
| 诗歌地点链 | 按 年代 → 地点 → 诗人 → 诗词 组织，见 `data/poetry/place-chain.json` |

诗词相关代码与数据都在 `data/poetry/`、`js/atlas_poetry.js`、`scripts/build_poetry.js` 等处，
不改变上游的地图、人物、专题页逻辑。移除只需删掉 `index.html` 里 `atlas_poetry.js` 的 `<script>`。

## 快速开始

纯静态网页，无需安装依赖：

```bash
python -m http.server 8000
# 或
npx serve .
```

浏览器打开 `http://localhost:8000`。**必须用 HTTP 打开**，双击 `index.html` 会因 `fetch` 被拦截而白屏。

Docker：`docker compose up -d --build` → `http://localhost:8008`。

## 诗词数据

```bash
node scripts/build_poetry.js --from ../poem_solo/poem_solo   # 生成索引与正文
node scripts/build_place_chain.js                            # 生成地点链
node scripts/audit_poetry_chronology.js --list 40            # 看待核清单
node scripts/sync_version.js                                 # 刷新资源指纹
```

改动前请读 [data/poetry/README.md](data/poetry/README.md)：**行迹站点的年份不是诗作年份**，
年份与地点只能来自 `data/poetry/chronology.json`。

## 许可与数据来源

- 代码与地图数据沿用上游 **GPL-3.0**；郡/州/府边界（CHGIS）仍限学术非商业、不得再分发。
- **同期世界层**：现代国界来自 Natural Earth（Public domain）；世界政权面积来自 Cliopatria（CC BY 4.0）；
  `data/world/china-events.json` 由中国主图里程碑派生，随项目 GPL-3.0；人物志
  `data/world/figures.json` 为本站整理（CC BY 4.0），引文原文为公有领域或短引文，出处见文件内
  `source` / `sourceUrl`。以上均只作同期背景参照，不表示历史疆域或主权主张，
  详见 `data/world/README.md`。
- **诗歌文本层不适用 GPL-3.0**：上游数据源中 chinese-gushiwen 未声明许可、sheepzh/poetry 禁止商用，
  故诗词文本仅供学习交流，不得商用。商用请自行替换 `scripts/build_poetry.js` 的数据源。

## 版本与变更

- 版本号见 `VERSION.json`，与上游版本不通用
- 变更记录见 [CHANGELOG.md](CHANGELOG.md)
- 提交与同步规范见 [docs/git-workflow.md](docs/git-workflow.md)（Gitee 主仓 + GitHub 备份）

## 工作流速查

```bash
bash scripts/git/setup.sh     # 首次：接入 Gitee / GitHub / upstream 三个远程，启用 pre-push 钩子
bash scripts/git/publish.sh   # 日常发布：推 Gitee → 镜像 GitHub → 双远程校验（一条命令）
bash scripts/git/verify.sh    # 只校验：工作区、双远程 SHA、标签、指纹、数据产物
bash scripts/git/sync.sh      # 只镜像：推完 Gitee 后同步到 GitHub
```

推之前 `.githooks/pre-push` 会校验资源指纹与四个构建产物，落后就阻止推送。
