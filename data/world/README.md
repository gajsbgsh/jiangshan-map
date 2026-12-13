# 同期世界数据（data/world）

供侧栏「中国 / 世界」切页与「中国 / 全球」地图切换使用。五份文件都是构建期产物，运行时不访问外部服务。

> **刷新**：`countries.json` 与 `ne_110m_admin_0_countries.geojson` 是上游产物，
> 用 `node scripts/refresh_world.js` 更新（`--check` 只看不动）。
> 来源版本记录在 `source-meta.json`，流程与取舍见 [../../docs/world-data.md](../../docs/world-data.md)。
> 其余四份是本站撰写的文本或派生产物，不随上游变化。

## 文件

| 文件 | 内容 | 条目 | 体积（raw / gzip） | 许可 |
|---|---|---|---|---|
| `events.json` | 世界事件短句（不含中国本土） | 373 条，前 403–2026 | 25.7KB / 10.0KB | CC BY 4.0（本站自写文本） |
| `china-events.json` | 中国主图里程碑派生的坐标事件层 | 542 条，前 403–2010 | 69.7KB / 29.4KB | 随本项目，GPL-3.0 |
| `polities.json` | 政权时间片 | 50 片 × 每片 ≤10 个政权 | 25.8KB / 6.6KB | CC BY 4.0（Cliopatria） |
| `figures.json` | 四组中外同代人物志 | 4 组 | 4.0KB / 2.3KB | CC BY 4.0（本站整理；引文出处见数据） |
| `countries.json` | 现代国家 / 地区边界 | 175 个要素，279 个多边形，149 个可标注 | 224.8KB / 73.0KB | Public domain（Natural Earth） |

## events.json

```json
{
  "v": 1,
  "e": [[-399, "苏格拉底在雅典受审，被判饮鸩而死", "eu", "雅典"]]
}
```

- 年份为整数，公元前用负数，无公元 0 年；范围 `-403`–`2026`。
- 区域码：`ea` 东亚、`ca` 中亚、`sa` 南亚、`wa` 西亚北非、`eu` 欧洲、`af` 非洲、`am` 美洲、`oc` 大洋洲、`gl` 全球。
- 中国本土事件不重复收录；Cliopatria 中的中国政权仍保留在政权列表，用于「汉与罗马」这类面积对照。
- 条目为本站自写短句，据 Wikipedia 年表页与 Wikidata 核订，不直接摘录受版权保护的叙述。
  日期有争议的加「约」或写「传统日期」，不假装精确。

## china-events.json

```json
{
  "schema": 1,
  "count": 542,
  "e": [[-403, "周威烈王命韩、赵、魏为诸侯（三家分晋）", "cn", "洛阳 · 晋阳", 112.45, 34.62, "zhanguo"]]
}
```

- 从中国主图 `js/map_data.js` 的 `DYNASTY_DATA[].milestones` 派生，**只用于世界地图中国区域的事件点与信息卡/侧栏联动**，
  不回写、也不改变 `events.json` 的「世界事件不含中国本土」口径。
- 字段：`[year, title, region, place, lng, lat, dynastyKey]`；`region` 固定为 `cn`，坐标取里程碑的 `coord` 主点。
- 年份范围前 403–2010；542 条，按年份、标题去重；坐标限定在东经 60°–150°、北纬 0°–60°。
- 来源为项目内中国历史地图数据，随项目以 GPL-3.0 分发；事实核订来源同主图。

## polities.json

```json
{
  "v": 1,
  "step": 50,
  "slices": [
    {"y": -400, "p": [["阿契美尼德王朝", "Achaemenid Empire", 499.3, "Q389688"]]}
  ]
}
```

- 50 个切片：前 400–2000 每 50 年一片，另加 2024 一片。
- 每片按控制面积取前 10；面积单位为万平方公里（源数据 `Area` 为 km²，已除以 1 万）。
- 按 Wikidata QID 去重，同名聚合行（名称含括号）已过滤；中文名为本期人工校订，新增切片时需补译。
- 只作同期背景参照，不代表边界主张；页面不绘制这些多边形。

## figures.json

```json
{
  "v": 1,
  "f": [
    {
      "id": "socrates",
      "era": "轴心时代",
      "range": [-469, -390],
      "name": "苏格拉底",
      "dates": "前469—前399",
      "cn": "墨子 · 约前470—前390",
      "bio": "……",
      "link": "……",
      "quote": "未经省察的人生不值得过。",
      "source": "柏拉图《申辩篇》38a",
      "sourceUrl": "https://atlas.perseus.tufts.edu/…"
    }
  ]
}
```

- 四组中外同代人物：苏格拉底 / 墨子、但丁 / 关汉卿、莎士比亚 / 汤显祖、爱因斯坦 / 鲁迅。
- 字段：`id`、`era`、`range`（起止年）、`name`、`en`、`dates`、`place`、`role`、`bio`、`cn`、`link`、`quote`、`source`、`sourceUrl`、`original`。
- 生卒取通行系年，不能确定者加「约」；引文为中文意译，`original` 保留原文，`source` / `sourceUrl` 标明作者、篇目与可核验页面。
- 侧栏按与当前年份的距离排序，默认显示前 2 组，可展开全部 4 组；选择国家 / 地区筛选时隐藏，避免与区域事件争夺注意力。
- 文本为本站整理，CC BY 4.0；引文原文为公有领域或短引文，中文意译不替代原典。

## countries.json

```json
{
  "schema": 1,
  "source": "Natural Earth 1:110m Cultural Vectors — Admin 0 Countries",
  "license": "Public domain",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "id": "FRA",
        "zh": "法国",
        "zht": "法國",
        "en": "France",
        "fullZh": "法国",
        "fullZht": "法國",
        "fullEn": "France",
        "type": "Country",
        "continent": "Europe",
        "subregion": "Western Europe",
        "region": "eu",
        "labelX": 2.5,
        "labelY": 46.5,
        "labelRank": 2,
        "population": 67060000,
        "area": 643801
      },
      "geometry": { "type": "Polygon", "coordinates": [] }
    }
  ]
}
```

- 来源：[Natural Earth 1:110m Admin 0 Countries](https://www.naturalearthdata.com/downloads/110m-cultural-vectors/)
  的 GeoJSON；源文件约 820KB，**Public domain**，可商用、可修改，无需署名。
- 只保留地图需要的字段；坐标四舍五入到 3 位小数（约 100m），清理重复点与无效环。
- **台湾并入中国**（`TWN` 合并进 `CHN`），中国名称显示为「中国 / 中华人民共和国 / China」；
  南极洲（`ATA`）因 Mercator 在 -90° 不可有限投影而省略。
- 按面积从大到小排序，保证小国 / 岛国绘制在上层、可点击；`labelRank` 控制标签分级显示。
- 大洲 / 次区域映射为事件区域码，供国家卡片与侧栏联动：
  东亚 / 东南亚 → `ea`，南亚 → `sa`，中亚 → `ca`，西亚与北非 → `wa`，欧洲 → `eu`，
  撒哈拉以南非洲 → `af`，美洲 → `am`，大洋洲 → `oc`，其余 → `gl`。
- 运行时只在首次切到全球地图时由 `js/atlas_world_map_boot.js` 懒加载；
  深链接 `?map=world`，选中国家可加 `?map=world&country=FRA`。
- 世界地图的朱砂点来自 `china-events.json`，按当前年份 ±35 年绘制；点击中国或事件点会联动
  侧栏「世界」页的 `cn` 筛选，国家卡同时使用同一窗口计数。

### 生成与校验

```bash
node scripts/build_world_countries.js          # 需要时下载源文件，重写 countries.json
node scripts/build_world_countries.js --check  # 校验提交文件与源文件生成结果一致
node scripts/build_world_china_events.js       # 从 map_data.js 重写 china-events.json
node scripts/build_world_china_events.js --check
```

默认源文件为 `data/world/ne_110m_admin_0_countries.geojson`，不存在时从 jsDelivr 的
`nvkelso/natural-earth-vector` 镜像下载。生成脚本会输出要素数、多边形数、raw / gzip 体积
与可标注国家数；`--check` 在当前目录直接比对，不修改文件。

### 生成口径

1. 取 [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) 的 `cliopatria.geojson`（整包约 45MB，不入库）。
2. 对每个采样年 `y`，筛 `FromYear <= y <= ToYear` 的 feature，按 `Area` 降序。
3. 按 `Wikidata` QID 去重（无 QID 时按名称），取前 10，写入 `{y, p}`。
4. 中文名用人工映射表覆盖；本期 211 个高频政权全部有中文名，无英文回退。
5. 原始文件与生成脚本在离线环境执行；仓库内只保留产物与校验脚本。

## 校验

```bash
node scripts/build_world.js --check
node scripts/build_world_countries.js --check
node scripts/build_world_china_events.js --check
```

检查：JSON 可解析、年份在范围内且无 0 年、区域码合法、事件按年排序、同年同题不重复、
政权切片年份为整数、每片不超过 10 条、面积为正、QID 形如 `Q123`；
人物志每组字段完整、`range` 起止有序、`id` 唯一、`sourceUrl` 为 http(s)。
中国事件额外检查 542 条里程碑、坐标范围、`region=cn` 与 `map_data.js` 派生结果一致。
国界文件额外检查要素数、多边形数、raw / gzip 体积与源文件生成结果一致。

不带 `--check` 时会先按年份排序，再以「一行一条」的紧凑格式重写 `events.json`。

## 许可与署名

- **Cliopatria**：CC BY 4.0，Seshat Global History Databank。署名见页面脚注与
  `README-DERIVED.md`；修改说明：按 50 年切片、按面积取前 10、补中文名、面积换算为万 km²。
- **Natural Earth**：Public domain。`countries.json` 为 1:110m Admin 0 Countries 的
  字段裁剪、坐标取整与台湾合并产物；现代边界只作全球参照，不代表历史疆域或主权主张。
- **事件文本**：本站自写，CC BY 4.0；事实核订来源为 Wikipedia / Wikidata，不复制其叙述。
- **china-events.json**：由中国主图里程碑派生，随本项目以 GPL-3.0 分发；仅作中国区域事件点，
  不改写世界事件口径，也不表示历史疆域或主权主张。
- **figures.json**：人物生平与中西对照文字为本站整理，CC BY 4.0；引文原文为公有领域或短引文，
  中文为意译，具体出处见每条 `source` 与 `sourceUrl`。
- 本项目代码为 GPL-3.0；数据许可与代码许可分开，商用或再分发时请保留上述署名。

