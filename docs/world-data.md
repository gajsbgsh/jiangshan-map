# 世界底图数据的刷新机制

`data/world/` 下有五份文件，来源分两类，刷新方式完全不同——混在一起会导致
「上游一变就覆盖掉人写的内容」，所以先把边界划清。

| 文件 | 来源 | 谁维护 | 刷新方式 |
|---|---|---|---|
| `countries.json` | Natural Earth 1:110m（公有领域） | 上游产物 | `scripts/refresh_world.js` |
| `ne_110m_admin_0_countries.geojson` | 同上，原始下载件 | 上游产物 | 同上 |
| `events.json` | 本站撰写（CC BY 4.0） | 人 | 手工增补，不自动刷新 |
| `polities.json` | 本站整理（Cliopatria 派生） | 人 | 手工增补 |
| `figures.json` | 本站整理（引文有出处） | 人 | 手工增补 |
| `china-events.json` | 由中国主图 milestones 派生 | 构建产物 | `build_world_china_events.js` |

**结论：只有前两行会因为上游更新而变。** 后四行是内容，不是数据管道。

## 为什么需要「刷新机制」而不是「重新下载一次」

上游是浮动引用：

```
https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/...
```

`@master` 会动。没有基线时，三个问题都答不了：

1. 我们停在哪一版？
2. 上游变了吗？
3. 变了之后地图上少了哪个国家？

所以 `data/world/source-meta.json` 记下 sha256 + 要素数 + 抓取日期。
比对看哈希，不看日期——日期只能说明「我们什么时候取过」，不能说明「内容一样」。

## 三条命令

```bash
# 1. 只看不动：是否落后于上游（可放进定时任务）
node scripts/refresh_world.js --check

# 2. 先看会变什么：下载到临时文件，列出要素与国家的增删，不覆盖
node scripts/refresh_world.js --dry-run

# 3. 正式更新：备份 → 覆盖 geojson → 重建 countries.json → 写 meta
node scripts/refresh_world.js
```

`--check` 与 `--dry-run` 都不会改动仓库里任何文件；`--check` 连临时文件都删掉。

网络不可用时脚本以退出码 2 结束并明说原因，**不会静默成功**——
一个「看起来成功但什么都没做」的刷新脚本，比没有更糟。

## 更新之后必做

```bash
node scripts/build_world.js --check   # 确认 373 事件 / 50 政权切片仍自洽
node scripts/sync_version.js          # 刷新 index.html 的资源指纹
node scripts/validate_atlas.js --fast # 全球地图相关 E2E 会兜住边界异常
```

然后照常提交。`countries.json` 是运行时 fetch 的，没有 `?v=` 指纹，
所以**不要只改数据不提交**——部署后 CDN 缓存可能仍给旧文件，
刷指纹这一步是给 HTML 侧用的，数据侧靠提交时间。

## 什么时候该跑

- **每月一次**：`--check` 足够，绝大多数月份结论是「一致」。
- **上游发新版本时**（Natural Earth 从 5.x 升到 6.x）：跑 `--dry-run` 看增删，
  确认没有意料之外的大改，再正式更新。
- **发现地图上边界明显不对**（某国缺失、某地区归属错）：先 `--check`，
  若显示一致，说明是 `build_world_countries.js` 的名称映射需要改
  （`SHORT_NAMES` / `EXCLUDE_IDS`），不是数据过期。

## 已知的取舍

- **只做现代国界，不叠历史政权**。Natural Earth 表达的是当代国家位置，
  历史疆域另有 224 张快照，不混进同一张图。
- **台湾并入中国要素**（`build_world_countries.js` 里处理），
  全球参照图与主图口径必须一致。
- **南极洲排除**（`EXCLUDE_IDS` 含 `ATA`）：墨卡托投影在 -90° 无有限值，
  且它不是国家、没有事件。
- **坐标取 3 位小数**（约 100m）：110m 精度底图上，再多位数是浪费体积。
