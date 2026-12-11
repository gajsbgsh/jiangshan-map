# 诗词模块 · data/poetry

本目录是诗词模块的**数据与配置中枢**。代码仍按项目约定分布在 `js/`、`scripts/`，但所有诗词相关的
路径、阈值、核订规则都收在这里，改配置不用翻代码。

## 模块边界

| 属于本模块 | 说明 |
|---|---|
| `data/poetry/config.json` | 唯一配置入口：源路径、输出路径、检索权重、分组规则 |
| `data/poetry/chronology.json` | **人工核定的系年表**，年份与地点的唯一权威，每条带 `basis` / `conf` |
| `data/poetry/place-chain.json` | 生成物：年代 → 地点 → 诗人 → 诗词 |
| `data/poetry/audit-report.json` | 生成物：核对报告（待核清单 + 校验结果） |
| `js/atlas_poetry.js` | 前端混入：检索、诗卡、地图联动 |
| `js/atlas_poem_detail.js` | 前端混入：诗文详情页（注释/译文/赏析），懒加载 |
| `js/poetry_index.js` | 生成物：检索索引（约 2.6 MB，懒加载） |
| `js/poetry_lines.js` | 生成物：正文（约 848 KB，打开诗卡才加载） |
| `js/poetry_notes_index.js` | 生成物：注疏清单（62 KB，首次开诗卡才加载） |
| `js/notes/nN-<hash>.js` | 生成物：注疏分块（14 块 / 7.6 MB，按块加载） |
| `data/poetry/prose-seed.json` | 古文策展清单（144 条；optional＝源库确无，缺失不阻断） |
| `js/prose_index.js` | 生成物：古文目录（123 篇 / 30 KB，随诗库索引预取） |
| `js/prose_body.js` | 生成物：古文正文与注疏（836 KB，点开某篇才取） |
| `scripts/build_poetry.js` | 构建器：诗库 → 索引 + 正文 |
| `scripts/build_poetry_notes.js` | 构建器：诗库 → 注疏清单 + 分块（注释/译文/赏析） |
| `scripts/build_prose.js` | 构建器：全库 + 策展清单 → 古文目录 + 正文 |
| `scripts/sync_poem_keys.js` | 把系年表与诗库 id 对上（poemKey 外键），缺失即报错 |
| `scripts/build_place_chain.js` | 构建器：索引 + 系年表 → 地点链 |
| `scripts/audit_poetry_chronology.js` | 核对器：校验已核条目、输出待核清单 |
| `docs/poetry.md` | 设计说明、字段格式、性能与限制 |

不属于本模块但被依赖：`js/map_data.js`（18 朝代起止年、地名点位）、`js/lore_core.js`（人物档案）、
`js/lore_detail.js`（行迹站点）。这三个只读，不修改。

## 数据流

```
poem-solo 数据集
   │  build_poetry.js（读 config.json 的 source/output）
   ├─→ js/poetry_index.js   诗 + 诗人 + 名句（含 year/place/meta）
   ├─→ js/poetry_lines.js   正文
   └─→ build_poetry_notes.js ─→ js/poetry_notes_index.js + js/notes/nN-<hash>.js
          （remark / translation / shangxi，按作者分块，供详情页按需取）
            │
            ├─ build_place_chain.js ─→ data/poetry/place-chain.json
            │      （只收同时有核定年与核定地点的诗；缺一项进 pending）
            │
            └─ audit_poetry_chronology.js ─→ data/poetry/audit-report.json
                   （校验 + 待核清单，带可核性评分）
```

`chronology.json` 是手工维护的输入；其余 JSON 都是生成物，**不要手改**。

## 定年规则（最重要的一条）

**行迹站点的年份不是诗作年份。** 站点记的是「此人此年到此地」，诗可能写于停留期的另一年，
也可能写在路线上没设站的别处。实测按站点定年，13 首里错 4 首。

因此：

1. 年份与地点只能来自 `chronology.json`；
2. 站点只用来补坐标（`settlements` 只覆盖 825 个城，夔州、渝州、白帝城、黄州、江夏、琼州、庐山都不在其中）；
3. 新增条目必须写 `basis`，有网页来源的填 `src`；
4. 年份必须落在作者生卒内（`audit` 会校验），否则说明 `span` 或年份之一有误。

## 置信度

| conf | 含义 | 卡片显示 |
|---|---|---|
| `exact` | 通行定论 | `767 年` |
| `circa` | 约某年，有实质异说 | `约 736 年` |
| `disputed` | 年份本身有争议 | `767 年（存疑）` |
| 未收录 | 未核定 | `创作时地待考` |

未核定的诗不按朝代或生卒年凑一个精确数字——留白比猜一个更好。

## 逐首核对的执行方式

```bash
# 1. 看现状与待核清单（按可核性排序）
node scripts/audit_poetry_chronology.js --list 40

# 2. 按清单逐条查证，写入 chronology.json：
#    year / place / coord（地名表没有时自填）/ conf / basis / src

# 3. 校验新增条目是否自洽
node scripts/audit_poetry_chronology.js --strict

# 4. 重建与出链
node scripts/build_poetry.js
node scripts/build_poetry_notes.js      # 注疏清单 + 分块（改了源诗库才需要）
node scripts/build_prose.js             # 古文目录 + 正文（改了 prose-seed 才需要）
node scripts/sync_poem_keys.js          # 系年表补 poemKey；新增条目后必跑
node scripts/build_place_chain.js
node scripts/sync_version.js
```

可核性评分规则（`audit` 里实现）：

| 分 | 依据 |
|---|---|
| +3 | 作者有行迹（可对照站点年份与地点） |
| +2 | 题中出现、且能在地名表查到的地名 |
| +2 | 已有 `composed` 地点 |
| +1 | 人物档案有生卒（可做上下界校验） |

当前：高可核 6 首（均因系年无定论暂缓）、中可核 258 首、其余 9,604 首仅能按朝代归类。
古文 123 篇另有目录（`js/prose_index.js`），其中 17 篇复用本表获得编年。

## 修改守则

1. 先改 `chronology.json`，再跑构建，不要手改 `js/poetry_*.js` 与 `place-chain.json`；
2. 改 `config.json` 的输出路径后，记得同步 `index.html` 的脚本引用与 `sync_version.js` 的资源登记；
3. 每条核订都要能回答「依据什么」——`basis` 为空或少于 8 字，`audit --strict` 会失败；
4. 同一首诗在诗库里可能有重复条目（如《六月二十日夜渡海》两条），以题名+作者为键去重，不要删数据。
