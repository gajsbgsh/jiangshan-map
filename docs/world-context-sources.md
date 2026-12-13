# 同期世界模块 · 数据源与开源项目调研

> 调研日期：2026-12-11。星数、最后推送时间、许可证均以当日 GitHub / npm 页面为准；API 可用性为当日实测。
> 目标：给「江山时序」增加一层「同一年，世界在发生什么」的背景展示，不改动现有中国疆域主图。
>
> **2026-12-11 v2.18 更新**：中国 / 全球地图切换已落地。全球层改用 Natural Earth 1:110m
> 现代国家 / 地区边界（Public domain），只作当代位置参照；Cliopatria 历史政权仍只以面积列表出现，
> 不叠历史多边形。2.17 的「只做侧栏文字」判断保留为当时的取舍记录。
>
> **2026-12-11 v2.19 更新**：全球地图增加中国事件坐标层（`china-events.json`，542 条）
> 与朱砂事件点；中国选择改用 `cn` 事件范围，解决「世界地图中国区域无事件」。

## 结论

1. **GitHub 上没有可直接引用的「全球编年事件库」。** 政权与边界数据很成熟（Cliopatria、historical-basemaps、OpenHistoricalMap），事件数据则要靠 Wikidata / Wikipedia 年表页自建。检索到的纯事件包要么停更多年，要么只覆盖近代，要么没有坐标和中文。
2. **最值得参考的组合：Cliopatria 回答「世界上有谁」，Wikipedia / Wikidata 回答「发生了什么」，Chronas 回答「怎么摆」。** 前两者做数据，后者做产品形态参考。
3. **Chronas 的 API 可直接用，但不能当唯一事件源。** 实测事件接口单次最多返回 10 条，公元前 1000 年为 0 条，现代年份止于 2000 年；事件类型偏战争。它更适合提供「按年的政权 / 人口 / 宗教快照」。
4. **2.17 只做侧栏文字与政权列表，2.18 补现代国家参照层。** Cliopatria 的全球多边形仍不与中国疆域主图叠加；全球地图用 Natural Earth 的现代边界，历史政权只以面积列表出现，避免两套边界体系冲突。

## 2.17 一期落地（2026-12-11）

实际交付比方案 A 收敛，先保证「可审核、可维护、不占首屏」：

| 项 | 方案 A 原计划 | 一期实际 |
|---|---|---|
| 政权时间片 | 约 110 片，每片前 30 | **50 片**（前 400–2000 每 50 年 + 2024），每片**前 10** |
| 事件 | 1500–2500 条，按 50 年分块 | **373 条**，单文件 `data/world/events.json` |
| UI | 侧栏切页 + 区域分组 + 世界小图定位 | 侧栏「中国 / 世界」切页，事件按年份平铺，不做世界小图 |
| 深链接 | `?view=world&year=` | 已支持 `?view=world`（与 `year` 并用） |

- **政权**：`data/world/polities.json`，26.4KB。按 `Area` 排序、QID 去重取前 10；面积换算为万 km²。
  中文名为本期人工校订（211 个高频政权，无英文回退）。原计划 110 片太占体积，50 片对本项目
  「前后 35 年」的阅读窗口已经足够；前 30 会挤占侧栏，前 10 能覆盖同期主要格局。
- **事件**：`data/world/events.json`，25.7KB。前 403–2026，八个区域 + 全球；中国本土事件不重复收录。
  条目为自写短句，据 Wikipedia 年表页与 Wikidata 核订。本期在离线环境生成，Wikidata/Wikipedia
  查询不稳定（503），因此没有做自动化抓取，先以人工整理保证可审核；扩写时再补构建脚本。
- **UI**：`#chronicle-pane` 顶部切页；世界页取当前年 ±35 年，不足 4 条放宽到 70/110/160 年；
  默认按距今年份取 5 条、可展开，政权默认 5 个、可展开 10 个。英文界面隐藏，避免中英混排。
- **体积**：`js/atlas_world.js` 14.1KB（gzip 4.5KB）、`js/atlas_world_boot.js` 1.1KB（gzip 0.6KB）；
  首屏同步脚本 356.4KB / 上限 356.7KB，数据与主模块均在 idle 后加载。
- **2.17 未做（2.18 已补现代国家参照层）**：世界边界叠加、世界小地图、事件坐标、英文事件文案。
  其中现代国家参照层已在 2.18 落地；历史政权边界、事件坐标与英文事件文案仍未做，不影响
  「同一时期世界正在发生什么」的阅读。

## 2.18 全球地图落地（2026-12-11）

| 项 | 2.17 | 2.18 |
|---|---|---|
| 地图范围 | 仅中国历史舆图 | 顶部「中国 / 全球」切换，与侧栏「中国 / 世界」双向同步 |
| 全球底图 | 无 | **Natural Earth 1:110m Admin 0 Countries**，175 个要素 / 279 个多边形 / 149 个可标注 |
| 历史政权 | 侧栏面积列表 | 不变；不叠 Cliopatria 历史多边形 |
| 交互 | 时间轴 + 中国地图 | 国家悬停提示、点击选中、朱砂描边、信息卡、侧栏地区筛选；滚轮 / 拖拽 / 捏合 / 双击 / 复位 |
| 深链接 | `?view=world` | 增加 `?map=world`、`?map=world&country=FRA` |
| 体积 | 侧栏模块 14.1KB / gzip 4.5KB | 新增 `atlas_world_map.js` 35.4KB / gzip 9.7KB；`countries.json` 224.8KB / gzip 73.0KB，均懒加载 |
| 首屏 | 356.4KB gzip | 358.6KB gzip（368,000B 上限，余 797B） |

- **为什么不用 historical-basemaps / Cliopatria 做全球底图**：historical-basemaps 的 43 个快照
  以国家 / 文化区为单位，边界粗；Cliopatria 是历史政权边界，叠在中国主图上会与中国疆域
  互相冲突。2.18 只需要「国家在哪里、点得中、能带出同期事件」，现代国家参照层足够，
  且 Natural Earth 是 Public domain，字段干净、体积可控。
- **为什么台湾并入中国**：全球参照层必须与中国主图的政治口径一致，避免同一页面出现两套中国边界；
  数据说明与页面图例都注明「现代国家 / 地区参照，不表示主权立场」。
- **为什么南极洲省略**：Mercator 在 -90° 不可有限投影；南极洲无同期事件、也不是国家，
  省略后地图不被极端纬度拉长。
- **可复用结论**：如果后续要做历史政权图层，应单独做「历史图层」，按世纪切片、逐帧审核，
  不要在这张现代国家参照图上叠加。

## 2.19 中国事件映射与视觉层（2026-12-11）

- **问题**：全球地图中国区域没有事件，不是投影或区域码计算错误，而是两层缺口叠加：
  1. `events.json` 明确不收录中国本土事件；`countries.json` 的 `CHN.region` 是 `ea`，
     选中国时只取到日本、朝鲜半岛、东南亚等东亚事件；
  2. 全球地图当时没有事件标记图层，世界事件也没有经纬度字段，无法把中国主图事件画到对应位置。
- **修复**：新增 `scripts/build_world_china_events.js`，从 `DYNASTY_DATA[].milestones` 派生
  `data/world/china-events.json`（542 条，`region=cn`，带 `coord` 经纬度）；中国国家卡片、
  侧栏筛选和事件点都走 `cn` 数据，其他区域仍走 `events.json`，原 373 条与区域计数不变。
- **视觉**：国家按区域加极轻的纸张色差，海洋改渐变并加洋名，增加暗角；中国区域显示当前年
  ±35 年的朱砂事件点，支持悬停/点击跳年；图例增加「朱砂点：中国同期事件」。
- **验证**：`node scripts/build_world_china_events.js --check`、`node scripts/build_world.js --check`、
  `node scripts/build_world_countries.js --check` 均通过；真实页面验证中国 1000 年 13 个事件点、
  中国卡 13 条、侧栏 13 条；法国仍 3 条；390px iframe 下卡片切为底部抽屉。

## 2.20 人物志（2026-12-11）

- **目标**：在「世界」页的事件与政权之外，补一层可读的人物入口；不做人物大全，只用四组
  中外同代人把「同一时期」落到具体的人身上。
- **四组**：苏格拉底 / 墨子（轴心时代）、但丁 / 关汉卿（中世纪末）、莎士比亚 / 汤显祖
  （文艺复兴）、爱因斯坦 / 鲁迅（现代）。每组含背景与主要成就、同代中国对照、一句名言或
  西方诗歌片段，引文标作者 / 篇目，`sourceUrl` 指向可核验页面。
- **篇幅控制**：按与当前年份的距离排序，默认显示前 2 组，可展开全部 4 组；选择国家 / 地区筛选时隐藏，
  避免与区域事件争夺侧栏空间。人物生平压到 2 句以内，中国人物只作一句时间锚点。
- **引文口径**：正文用中文意译，`original` 保留原文；不收网络误传的「名人名言」。
  苏格拉底据柏拉图《申辩篇》38a，但丁据《神曲·地狱篇》I.1–3，莎士比亚据《皆大欢喜》
  II.vii，爱因斯坦据 1929 年《星期六晚邮报》访谈。
- **验证**：`node scripts/build_world.js --check` 通过；`figures.json` 缺失时人物志整块隐藏，
  世界事件与政权列表不受影响；390×844 竖屏无横向溢出。

## 总表

| 项目名称 | 主要内容 | 覆盖时间范围 | 许可证 | 维护状态（2026-12-11） | 可复用程度 | 可集成方式 |
|---|---|---|---|---|---|---|
| [Seshat-Global-History-Databank/cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) | 全球政权 / 政治体边界多边形，1600+ 政治体、约 1.4 万条记录；字段含 Name、geometry、Area、Type、FromYear/ToYear、Wikipedia、Wikidata、SeshatID | 前 3400 – 2024 | CC BY 4.0 | 活跃。89★，最后推送 2026-11-25，有版本号与 Zenodo DOI | **高**：结构化 GeoJSON、时间字段完整；整包 45MB，必须预处理 | 构建期按 25/50 年切片，生成「各年 Top-N 政权」JSON；若做地图，用 mapshaper 简化后按世纪分包，勿运行时加载整包 |
| [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector) | Natural Earth 官方矢量的 GitHub 镜像；Admin 0 Countries 含 177 个要素，字段 NAME、ADMIN、ISO_A3、CONTINENT、SUBREGION、POP_EST、geometry 等；1:110m 单文件约 820KB | 现代（无时间维度） | Public domain | 长期维护，Natural Earth 官方发布渠道之一；本页数据经 jsDelivr 镜像获取 | **高**：字段干净、体积小、无署名义务；但只有现代边界，不能表达历史疆域 | 本项目 `scripts/build_world_countries.js` 裁剪字段、坐标取整、台湾并入中国，输出 `data/world/countries.json`；前端懒加载，不运行时访问外部服务 |
| [aourednik/historical-basemaps](https://github.com/aourednik/historical-basemaps) | 世界国家 / 文化区边界快照，54 个年份，GeoJSON + SVG；字段 NAME、SUBJECTO、PARTOF、BORDERPRECISION；places.geojson 带 inhabitedSince/Until | 前 12.3 万年 – 2010；本站区间内有 43 个快照 | GPL-3.0 | 活跃。919★，最后推送 2026-12-01，159 fork | **高**：拿来即用；但边界粗，以国家 / 文化区为单位，不是政权细节 | 选 43 个快照转 TopoJSON 并简化，做「世界小地图」底图；GPL-3.0 与本项目许可证一致，兼容成本最低 |
| [Chronasorg/chronas-frontend](https://github.com/Chronasorg/chronas-frontend) / [chronas-api](https://github.com/Chronasorg/chronas-api) | 世界历史地图应用（React 19 + Vite）；API 提供按年的地区 / 政权表（名称、代码、文化、宗教、首都、人口）与事件元数据 | 实测前 1000 – 2000 可用（前 3000 与 2010 起均 404，更早年份未逐段通测） | 代码 MIT；数据 CC BY-SA 4.0（源自 Wikipedia） | 活跃。25★ / 14★，最后推送 2026-12-09 / 2026-12-10 | **中**：年份快照好用；事件密度低、偏战争、无古代事件 | 构建期抓 `/v1/areas/:year` 与 `/v1/metadata?year=:y&type=e` 缓存为 JSON；官方明确建议本地缓存，避免高频直连 |
| [OpenHistoricalMap/ohm-website](https://github.com/OpenHistoricalMap/ohm-website) | 众包全球历史地图（OSM 技术栈），要素带 start_date / end_date；提供 planet 文件、矢量瓦片、Overpass、MapLibre 样式与 maplibre-gl-dates 插件 | 无硬性起止；近代（约 1700 年后）最密，古代稀疏 | 数据默认 CC0（2022-08 起），个别要素可能为 ODbL / CC BY-SA；网站代码 GPL-2.0 | 活跃。27★，最后推送 2026-12-10，19,425 commits | **中**：细节最丰富，但数据重、许可按要素异构 | MapLibre 矢量瓦片 + maplibre-gl-dates 做独立世界地图；或 Overpass 按地点取单点沿革，不整库导入 |
| [owid/etl](https://github.com/owid/etl)（及已归档的 [owid/owid-datasets](https://github.com/owid/owid-datasets)） | Our World in Data 的数据管道与长时段指标：人口、GDP、预期寿命、战争死亡等 | 多数指标 1800 – 今；部分人口序列可回溯到公元前 10000 | 代码 MIT；数据 CC BY 4.0 | etl 活跃（167★，18,347 commits）；datasets 已归档（2025-04，756★） | **中**：指标型背景，不是事件；补「世界人口 / 人均 GDP」一条数字带很好用 | 构建期取 grapher CSV，生成同年一个数字条；不要运行时拉取，避免外部依赖 |
| [mattbierner/all-of-human-history](https://github.com/mattbierner/all-of-human-history) | npm 包，约 5000 年重大事件（起始年 + 一句英文 blurb） | 约前 3000 – 2015 | MIT | 停滞。6★，最后提交 2016-05，v0.0.2 | **低**：事件少、无坐标、无中文、取舍口径不明 | `npm i all-of-human-history` 后按年份过滤；只适合做原型占位，不建议进正式数据 |
| [NUKnightLab/TimelineJS](https://github.com/NUKnightLab/TimelineJS) | 叙事型时间轴，JSON / Google Sheet 驱动，可嵌入 | 工具，无数据 | MPL-2.0 | 已归档。8,917★，最后推送 2022-05-11 | **低**：只作交互与信息层级参考 | 参考其「一条主轴的卡片流」结构；不建议新引入已归档依赖 |
| [visjs/vis-timeline](https://github.com/visjs/vis-timeline) | 可定制交互时间轴 / 二维图组件（items、ranges、分组） | 工具，无数据 | Apache-2.0 OR MIT | 活跃。2,590★，最后推送 2026-12-11，v8.6.0 | **中**：组件成熟；与现有自绘时间轴可能功能重复 | `npm i vis-timeline`，做底部「世界事件密度」刷或中外对照轴；按需懒加载 |
| [maxlath/wikibase-sdk](https://github.com/maxlath/wikibase-sdk) | 查询 Wikibase / Wikidata 的 JS 工具函数，简化实体与 SPARQL 结果 | 工具，无数据 | MIT | 已归档。343★，2026-05 归档，v12.0.1 | **中**：仍可用，但无后续修复 | Node 构建脚本里取实体标签 / 拼 SPARQL；也可直接用 `fetch`，减少一个已归档依赖 |

## GitHub 之外，但绕不开的两个数据源

这两者不在 GitHub，然而「世界事件」若只靠 GitHub 仓库，内容会明显不足；建议在构建脚本里使用，最终产物仍是本站静态 JSON。

- **Wikidata（CC0）**：事件、人物、政权、坐标、多语言标签。可按「年份 + 事件类型 + sitelinks 数量」筛选，取中文标签与坐标。实测单年 `P585` 且 sitelinks ≥ 5 的条目有数十条，但直接用 `P31/P279*` 深挖「事件」子类会 504 超时，必须用**显式事件类白名单**（战役、战争、条约、围城、起义、灾难、远征、登基等）分批查，或改用预生成 dump。
- **Wikipedia 年表页（CC BY-SA 4.0）**：中文维基的「1000年」「1500年」「1800年」条目按区域罗列当年大事，叙述口径最接近「同一时期世界正在发生什么」。适合作为骨架，再由编辑改写成自己的短句；若直接翻译或摘录，需按 CC BY-SA 署名并以相同方式共享。

> 事实本身不受版权保护；**自己写的短句 + 来源链接**可以避开大部分文本许可问题。

## 推荐方案

### 方案 A（推荐）：政权层 + 事件层，双源分层

- **政权层**：Cliopatria 预处理为 `data/world/polities.json`。每 50 年一个时间片（约 110 片），取面积前 30 的政权，字段 `{ year, name, nameZh, areaKm2, wiki, wikidata }`。压缩后约 150–250KB，只存列表不存多边形。
- **事件层**：以 Wikipedia 年表页为骨架、Wikidata 补坐标与 QID，人工改写成 20–40 字短句。按 50 年分块，全库约 1500–2500 条，每块 ≤40KB，按需加载当前年份相邻两块。
- **UI**：在 `#chronicle-pane` 增加「中国 / 世界」切页。世界页顶部一行「同年世界主要政权」横条（按面积排序，点开跳 Wikipedia），下面按区域分组：东亚、中亚、南亚、西亚北非、欧洲、非洲、美洲。每条一行：年份 + 一句事件 + 地点，点地点可在世界小图上定位。
- **深链接**：`?view=world&year=1000`，复用现有 `year` 参数与时间轴状态。

### 方案 B（最快原型，1–2 天）：Chronas API 直取

- 构建期每 25 年抓一个样本年份（约 100 次请求），取 `/v1/areas/:year` 与 `/v1/metadata?year=:y&type=e`，落成时间片文件。
- 优点：一天能看见效果；政权、人口、宗教、首都都有。
- 缺点：事件单次最多 10 条、上古为 0、2000 年后没有；只适合验证交互，不适合作为最终内容。

### 方案 C（地图优先，二期）：世界小地图

- 轻量：historical-basemaps 的 43 个快照，TopoJSON + 简化，做独立的世界小地图，不与主图叠加。
- 重量：OpenHistoricalMap 的矢量瓦片 + maplibre-gl-dates，可拖年份看边界变化；依赖外部瓦片服务，需评估可用性。
- **不建议**把 Cliopatria 多边形直接叠在中国疆域主图上：两套边界体系会冲突，且历史疆域表述需逐帧审核。

## 与现有代码的接入点

| 位置 | 做法 |
|---|---|
| `data/world/` | `events.json`、`china-events.json`、`polities.json`、`figures.json`、`countries.json`、`README.md` 记来源与许可 |
| `scripts/build_world.js` | 校验事件年份、区域码、顺序、重复、政权切片字段与人物志字段；不改数据时用 `--check` |
| `scripts/build_world_china_events.js` | 从 `map_data.js` 派生中国坐标事件层；校验 542 条里程碑、坐标与 `region=cn` |
| `scripts/build_world_countries.js` | 从 Natural Earth 生成 / 校验 `countries.json`；字段裁剪、坐标取整、台湾并入中国 |
| `js/atlas_world.js` | 侧栏世界页 mixin，懒加载；地区筛选与地图选中联动 |
| `js/atlas_world_map.js` | 独立全球地图模块，懒加载；自绘 SVG、复用 `MercatorProjector` 与 app tooltip |
| `js/atlas_world_map_boot.js` | 约 1.9KB gzip 的切换 / 懒加载引导，登记在首屏预算 |
| `#chronicle-pane` | 「中国 / 世界」切页；世界页无数据时回退到「该地区此年份前后暂未收录世界事件」 |
| URL | `?view=world&year=<年>`、`?map=world&country=<ISO3>`；切换年份只重渲染列表 |
| i18n | 复用 `i18n_dict.js`；国家名按 `zh / zht / en` 三套字段，UI 文案随 `atlasApp.locale` 切换 |

数据形状建议尽量扁平，减少首屏与解析开销：

```json
{
  "y": 1066,
  "p": [["英格兰王国", "Kingdom of England", 130000]],
  "e": [["1066", "诺曼底公爵威廉登陆英格兰", "欧洲", 50.91, 0.49]]
}
```

## 许可证与署名

- 本项目代码为 **GPL-3.0**。Cliopatria 的 **CC BY 4.0**、historical-basemaps 的 **GPL-3.0** 与 GPLv3 兼容；Chronas 数据的 **CC BY-SA 4.0** 属单向兼容，合入后数据部分仍需按 CC BY-SA 署名并以相同方式共享，不能只写「本项目 GPL-3.0」。
- OpenHistoricalMap 默认 CC0，但个别要素带 ODbL / CC BY-SA，取用前要读该要素的 `license=*` 标签。
- Wikipedia 文本若翻译或摘录，按 CC BY-SA 4.0 署名；只取事实、自己重写则不触发。
- 建议在 `data/world/README.md` 固定一张「来源—许可—修改说明」表，和现有 `README-DERIVED.md` 的许可段落互相引用。

## 内容口径建议

- **区域配额**：每 50 年窗口至少覆盖七个区域各 1 条，欧洲条目占比不超过 40%，否则会做成「欧美大事记 + 中国」。
- **日期精度**：字段保留 `precision`（年 / 十年 / 世纪）。只有世纪精度的事件显示「约 11 世纪」，不假装有确切年份。
- **重要性口径**：优先「对后世有结构性影响」的事件（制度、技术、宗教、战争转折），不按 Wikidata sitelinks 单一排序——sitelinks 天然偏英语世界。
- **译名**：Cliopatria 的 1600+ 政权名为英文，先机器译再人工校前 300 个高频政权；同一政权跨年份的不同称呼要合并。

## 风险

- **覆盖偏差**：古代非欧地区事件稀疏，是数据源本身的问题，不是筛选能完全补齐的；需要在 UI 上明确「本层为背景参照，非完整年表」。
- **体量**：Cliopatria 整包 45MB、事件全库若不加控制可达数 MB；必须分块 + 懒加载，不能进首屏。
- **边界争议**：世界政权多边形涉及历史疆域表述，叠加在中国地图上风险高；一期只做文字列表，是最稳妥的边界。
- **外部依赖**：Chronas API、OHM 瓦片、Wikidata 查询都是外部服务；正式版应落成本地 JSON，构建时更新，不在运行时依赖。

## 检索过但不推荐

- `tavro/WorldHistoryTimeline`：7★，无许可证，2023 年后无更新，内容仅英文节点。
- `AcipenserSturio/log-scale-chronology`：1★，GPL-3.0，偏地质 / 史前尺度，历史段很薄。
- `Seshat-Global-History-Databank/seshat`：22★，无许可证，是数据库主程序而非可直接用的数据集；若需要社会复杂度指标，走 `seshat_api`（MIT）更稳。
- Histography、HistropediaJS：未找到可核实的官方仓库或已停止维护，不作为候选。

