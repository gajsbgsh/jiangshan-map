# 变更记录

本文件记录本仓库（衍生版）的变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)，与上游 `DeanChensj/jiangshan-map` 的版本不通用。

## [2.3.0] - 2026-12-10

### 新增
- **编年总览**（`?view=chronicle`）：十八朝一屏铺开，每朝「起止 / 都城 / 梗概 / 三条代表事件」，
  点卡片即落到该朝 `focusYear`，右侧既有史志栏展示完整年表；点某条事件直落那一年
- 总览内置筛选：按朝代名、都城、事件标题与地点过滤，统计行切换为「命中 N 朝 · M 件大事」
- `?view=chronicle` 深链接与 `view` 参数纳入 URL 状态（与 `year`/`person`/`terrain` 并列）
- `js/atlas_chronicle.js`：混入模块，原生 ES6，无新增依赖
- `docs/chronicle.md`：信息架构、数据字段映射、跳转规则、与参考仓库 CMRH-KG 的取舍

### 变更
- 从总览进入详情时临时置 `_suppressChronicleAutoScroll`，让侧栏停在朝代抬头而不是年中的事件，
  年表从头读起；年份高亮保留
- 窄屏落点后自动展开折叠的史志栏，否则详情不可见

### 说明
- `js/app.js` 本次改动为零；URL 与启动恢复均为包装既有方法
- 总览不新增数据文件与网络请求，全部取自已加载的 `DYNASTY_DATA`

### 修正
- `llms.txt` 中诗歌 `year` 的来源描述已过时（写的是"行迹站点"），改为核订表 `chronology.json`，
  并补上 `meta` 字段

## [未发布]

### 计划
- 继续按 `scripts/audit_poetry_chronology.js --list` 的队列核订系年（当前高可核 35 首待查）
- 评估部署层 gzip/brotli 与索引瘦身（见 `docs/poetry.md` 第 7 节）

## [2.2.0] - 2026-12-04

### 新增
- **诗词模块**：检索框支持诗题、诗句、诗人、名句四类命中，右上展开诗文卡
- 诗文卡提供「追随行迹」「此人全部作品」，有核定年月的可直接跳到那年那地
- `data/poetry/` 模块中枢：`config.json`（配置）、`chronology.json`（核订表）、`place-chain.json`（地点链）、`README.md`（边界说明）
- `scripts/build_place_chain.js`：按 年代 → 地点 → 诗人 → 诗词 生成链条
- `scripts/audit_poetry_chronology.js`：校验核订条目 + 输出按可核性排序的待核清单
- `scripts/git/`：`setup.sh`（双远程接入）、`sync.sh`（Gitee→GitHub 镜像）、`verify.sh`（一致性校验）
- `docs/git-workflow.md`：提交命名、同步流程、版本一致性、可追溯要求
- `docs/poetry.md`：字段格式、定年规则、性能测量与限制

### 数据
- 核订 24 条系年，对应 25 首诗，按 19 处地点入链（唐 13 处、北宋 6 处）
- 更正 4 处年份：登高 766→**767**、黄鹤楼送孟浩然之广陵 727 安陆→**730 江夏**、
  茅屋为秋风所破歌 760→**761**、六月二十日夜渡海 1097 儋州→**1100 琼州**
- 新增 2 首：宣州谢脁楼饯别校书叔云（753 宣州）、与夏十二登岳阳楼（759 岳州）
- 置信度分级：exact 21 / circa 4 / disputed 0；未核定的诗标「创作时地待考」，不凑精确数字

### 修复
- 依据摘要此前折叠在 `<details>` 里，默认不可见，观感等同于移除；改为常驻一行摘要 + 全文折叠
- 搜索排序：作者全等原先排在标题包含之后，搜「杜甫」会先出《沙丘城下寄杜甫》
- 检测到 `sync_version.js` 曾被覆盖回原版，导致新资源指纹未写入 `index.html`，已恢复并校验

### 变更
- 检索结果不再显示体裁：抽样 20 首错 16 首（《将进酒》标「词」、《绝句》标「五律」），
  字段保留在数据里，待上游修正后再接回界面
- 索引预取从 `load + 2.5s` 提前到 `load` 后立即，冷启动首搜从 1.2s 降到约 1.0s 内

### 性能
- `_poetryMatch`（1 万首诗 + 1 万名句）0.9–2.1 ms；稳定态输入到结果 8–122 ms
- 瓶颈为首次传输：索引 2.6 MB、正文 2.5 MB，均懒加载；已测 gzip 可减半传输时间

## [2.1.0] - 上游版本

本仓库自此版本开始接入诗词模块。上游变更见
[上游仓库](https://github.com/DeanChensj/jiangshan-map) 的提交历史。
