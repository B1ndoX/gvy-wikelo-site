# GVY 维科洛交易查询站

面向《星际公民》中文玩家的离线合同查询工具。页面提供搜索、分类、筛选、完整上交材料、奖励及物品获取方式；资源随站点静态发布，不需要账号或上传个人数据。

## 项目身份与文档导航

| 项目 | 位置或职责 |
| --- | --- |
| 唯一目录 | `/Users/bindox/Documents/Codex/Projects/starcitizen-crawler/gvy-wikelo-site` |
| GitHub / 正式分支 | `B1ndoX/gvy-wikelo-site` / `main` |
| 正式站 | https://wikelo.gvyvoyagers.vip/ |
| 托管 | Tencent Cloud EdgeOne Pages / Makers，项目 `gvy-wikelo-site`，产物 `dist/` |
| 运行时权威 | 与官网/蓝图统一准确Node24.18.0，以[.node-version](.node-version)为准；`.nvmrc`、根/锁文件engines、EdgeOne和Actions共同校验实际进程 |

每类正文只维护一处，入口不复制当前计数或完整发布记录。

| 要查什么 | 唯一正文 |
| --- | --- |
| 接手顺序、长期规则、授权及安全边界 | [AGENTS.md](AGENTS.md) |
| 项目、架构、模块与来源职责 | 本文 |
| 本地运行、验证、刷新、发布、恢复 | [OPERATIONS.md](OPERATIONS.md) |
| 当前本地/远端/正式状态、待办与限制 | [维科洛站相关.md](维科洛站相关.md) |
| 开发/发布节点、撤回方案、历史证据 | [CHANGELOG.md](CHANGELOG.md) |
| 整理前原文与旧 QA | [历史归档说明](docs/archive/2026-11-02/README.md)、[旧 QA 入口](design-qa.md) |

本机外部入口 `/Users/bindox/Documents/项目交接文档/维科洛站相关_副本.md` 只定位以上文件；保留旧文件名避免失联，不再复制交接正文。

## 前端与稳定数据

React + TypeScript + Vite 构建静态前端，生产不需要常驻 Node 服务。`src/App.tsx` 从 `versioned-data.json` 读取唯一 LIVE 数据集，从 `metadata.json` 读取版本/更新时间；搜索、筛选、排序及弹窗状态在浏览器本地维护。

| 路径 | 负责人/内容 |
| --- | --- |
| [src/App.tsx](src/App.tsx) | 查询、交易卡、交易/物品详情及仅详情内图片预览 |
| [CustomSelect.tsx](src/components/CustomSelect.tsx) | 菜单方向、视口边界、内部滚动和键盘选择 |
| [useDialogFocus.ts](src/lib/useDialogFocus.ts) | 单一顶层弹窗焦点、背景隔离、嵌套返回 |
| [ItemImage.tsx](src/components/ItemImage.tsx) | 本地图像及无图占位 |
| [styles.css](src/styles.css)、[blueprint-theme.css](src/blueprint-theme.css) | 基础样式和统一主题，由 [main.tsx](src/main.tsx) 最后加载主题 |
| [types.ts](src/types.ts)、[交易 Schema](data/schema/trades.schema.json) | 物品/交易类型与严格交易校验 |
| `src/data/generated/` | 稳定交易、物品、metadata、本地化和页面版本快照 |
| `data/source-snapshots/` | 人工来源快照、准确 ID 图片绑定、来源与获取方式补充 |
| `data/source-snapshots/reviewed-location-names.json` | 带终端ID和依据的补充地点译名，Git持久保存；官方唯一完整英文对应可优先替换，歧义时保持补充译名 |
| `data/localization/official-global-derived.json` | 已核验官方源的派生记录/离线测试输入，不是生产旧源回退 |
| `public/images/`、`public/assets/` | 发布图片、品牌、备案与图标 |
| `tests/`、`tests/fixtures/` | 数据、刷新、汉化、依赖与查询交互回归 |

默认只展示已发布交易；“交易状态 → 含未发布”可查完整记录，未发布项明确标注。查询覆盖上交和奖励物品的购买地点、获取说明中明确标记的地点、路线和矿点，不推断合同交付站点。关联交易跳转保留查询、新详情从顶部打开；需求数量依次比较 x、SCU、件、套各自合计，不跨单位相加。

视觉沿用 GVY 青金/深蓝语言，内部模型独立。卡片按可用宽度重排；详情采用紧凑宽度和可用视口高度，长内容内部滚动，少内容不强制满高。载具、护甲、武器/物品按类别和自然画幅适配；现役参数以主题源码为准，旧试调数值只作历史。

## 来源—字段职责

| 来源 | 使用范围 | 读取/证据 |
| --- | --- | --- |
| [Dumper's Repo Wikelo](https://dumpers-repo.com/wikelo/) | 精确 LIVE、合同 ID、需求/奖励、数量/单位、蓝图、声望和状态 | 公开 HTML/JS 字面量，Acorn 安全解析；主事实来源 |
| [Wikelo Trades](https://wikelotrades.com/how-it-works) | 次级合同交叉核验与交互参考 | manifest/启用 patch，旧补丁冲突留档，不覆盖新 LIVE |
| [Wiki Wikelo](https://starcitizen.tools/Wikelo)、[Emporium](https://starcitizen.tools/Wikelo_Emporium) | 背景、总体站点、声望及合同图片参考 | 人工已核验快照/可访问页面；总体站点不等于逐合同位置 |
| [Star Citizen Wiki API](https://api.star-citizen.wiki) | 说明、获取/制作、商店和图片 | 公开 JSON，图片按精确 class/UUID 核对；主交易结构没有可直接启用的图片 feed |
| [SC Market API](https://api.sc-market.space/docs) | 版本、物品、蓝图/制作二次校验 | 公开游戏数据 API，玩家挂单价格不写固定兑换 |
| UEX、RSI Community Hub、公开社区、用户实图 | 人工名称/图片二次核对 | 可核验页面/原图和离线来源记录，不进入自动猜图/配方判定 |
| 官方简中 | 可靠名称、制作材料和地点 | NAS 原件或本仓固定 commit 输入，见下文 |
| [蓝图站公开索引](https://lantu.gvyvoyagers.vip/data/blueprint-index.json) | 只判定可直达的制作页和任务框 | [blueprint-links.mjs](scripts/lib/blueprint-links.mjs) 在完整刷新或增量复查时读取一次，不在用户打开本站时请求 |

交易含稳定 ID、中英文名、类别、精确 LIVE、状态、声望、站点、完整需求/奖励及来源冲突；单位依 Schema 仅为 x、SCU、套、件，多奖励/蓝图不截断。物品含 `imagePath/imageSourceUrl/imageKind`、`acquisition[]`、`crafting`、`requiredBy[]/rewardedBy[]`。校验状态 verified / single_source / conflict / pending，原始冲突不丢弃；无逐合同站点绑定时为 missing。

## 刷新链路与负责人

1. [主工作流](.github/workflows/refresh-data.yml) 每 6 小时第 23 分钟调用 [check-live-version.mjs](scripts/check-live-version.mjs)，先查精确 LIVE、主 bundle HEAD 发布标识及 NAS 清单；北京时间计划 02:23/08:23/14:23/20:23。
2. [primary-review.mjs](scripts/lib/primary-review.mjs) 对同 LIVE、相同已审发布直接复用核验结果。未知发布、新 LIVE、待校准汉化或强制刷新时取一次正文，安全解析交易，核对身份、数量、单位和语义。全抓只复用该轮解析结果，校验运行及重试编号、时效、LIVE、汉化提交与 SHA、输入摘要及归一化配方指纹。临时 input.json 不进跨轮缓存。仅发布标识竞争时复查一次，禁止混用先后输入。汉化清单每轮刷新，短暂 Git 故障有限重试。
3. 新 LIVE、真实配方变化、待校准汉化或显式强制进入 [refresh-data.mjs](scripts/refresh-data.mjs)。[enrich.mjs](scripts/lib/enrich.mjs) 补资料：物品/蓝图按明确身份校验，辅助 LIVE 不得超前，不据此改写主源版本。通用 items 响应若明确 `is_vehicle:true`，同一查找标识继续查询 vehicles 资源，避免把缺少载具商店的通用响应当最终结果；普通物品仍使用 items。 [anomalies.mjs](scripts/lib/anomalies.mjs)/[content-policy.mjs](scripts/lib/content-policy.mjs) 检查异常及旧资料退化。新增地点的英文原名可随有效来源先发布，待汉化项只记刷新日志和内容审计提醒；两处共用 `localizationGaps`，不把翻译覆盖率当精确 LIVE 或来源有效性。
4. [semantic-fingerprint.mjs](scripts/lib/semantic-fingerprint.mjs) 归一化产品语义、复用未变对象；[version-datasets.mjs](scripts/lib/version-datasets.mjs) 保持唯一 LIVE 与稳定交易/物品同步。旧页面快照不同步，即使语义未变也会先备份再只修复快照。
5. 跳过全抓时用 [supplement-review.mjs](scripts/lib/supplement-review.mjs) 轮查实物（含仅作奖励的载具等），每轮最多 12 件；缺资料/错绑/待确认优先，24 小时冷却，普通项 7 天冷却。有两类积压时为普通项保留至少 4 个名额。Wiki 默认版本、物品与制作蓝图须对应主源精确 LIVE，任务 ID 与奖励池要一致。增量只更新来源、说明、获取与制作字段，不改合同、名称、图片或绑定。完整刷新和增量共用退化检查；`metadata.pendingCraftingIds` 持久记录待确认项，页面隐藏旧配方，未变对象的原始版本戳不是复查时间。
   完整刷新后或限量复查后都调用 [image-refresh.mjs](scripts/lib/image-refresh.mjs)：每轮最多 4 件缺图或指定复审实体，失败/缺图冷却 24 小时、最早检查优先；身份/精确 LIVE 变化重新排队。按合同实体类别寻找载具图，先排除拒图再限量。已有图不自动替换，蓝图不生成封面。两种队列无缓存时按时段轮换，云端只在主分支整轮成功后保存冷却。
6. 新图仅取 API 声明的 `https://media.starcitizen.tools`，原图优先，最多 3 个 URL；PNG/JPEG/WebP 签名/MIME与实际解码、短边≥96、长边≥256、比例≤8:1、≤12MiB/1600万像素，拒绝空白/透明/占位/重定向。`sharp` 仅在 Node 端解码，保存原字节与内容哈希路径，不进入前端 bundle。
7. 写前备份稳定数据/自动图来源，逐文件 `.next` 原子替换，并非数据库多文件事务。完整刷新绑定清单精确版本。main 安装前和推送前核对同一基线；候选统一审计/测试/Schema/构建一次，远端推进则中止，不在未测基线上重放。语义变化才提交 main→EdgeOne，无候选不构建/提交/部署。

即使物品复查队列为空，仍检查蓝图目标。制作校验蓝图 UUID 和产物全名；奖励蓝图核对唯一池及授予合同；解锁须同时在目标来源、任务奖励池与本站关系中出现，获取须有已核验任务链接或奖励物品实体 UUID、全名及正数数量。仅保存目标编号、题名及触发方式到 `metadata.blueprintLinks`，前端组装固定域名的 `#blueprint=` 或 `#mission=`。索引异版隐藏；短时不可达/结构损坏只保留同版未变、非待确认物品的已核实目标。恢复后自动补齐。制作材料遵循来源分组与最低品质，不能把备选项叠加。

主任务是唯一时钟。云端浅取当前提交、刷新必需文件和固定汉化输入；检测到候选才补齐工作区再审计。增量资料开始 35 秒后不再开新组，图片开始 45 秒后不再开新下载，已开始的请求按自身超时收尾。全抓遇必阻断的 API 状态先停；物品阶段达到 12 分钟后不开下一组，不发布不完整结果。相同图片 URL 仅同批复用已校验字节，逐项核对身份和拒图。

主轮成功后读取非生产分支 `automation-heartbeat` 的既有记录，满 14 天按文件 SHA 条件更新，不为保活触发全抓或生产提交。平台漏跑等下一次实际触发查最新输入，不补历史轮次。[应急入口](.github/workflows/refresh-watchdog.yml) 仅手动：超过 8 小时无成功且无活动实例才可补发非强制任务。

`.cache/http/`、`.cache/primary-source/`、`.cache/image-refresh/` 及 Actions no-op 记录可丢弃，不作为发布证明、不提交 main。本地 `data/backups/` 超过 14 天只提示；云端恢复 artifact 保留 14 天；无候选的补图轮次不新增稳定备份。

## 官方汉化输入

由用户手动将官方包放入 NAS。本站只读现有同步结果；汉化 SHA 变化由原刷新流程重新检查。名称提取在 localization.mjs 统一处理首行末尾的声望/蓝图附注，异常单项隔离，不改变原始包。reviewed-location-names.json 中 terminalLabels 将已核实的缩写还原为完整英文名后交给原翻译链路，不能用同名店推断终端身份。无星图记录的单品别名额外核对商品 URL。

保留同一NAS官方输入供机器人和两个工具站消费：机器人经共享输入只读挂载读取，两站经既有汉化同步服务进入各自固定commit分支。本站补充映射不改NAS原件、不改变其他项目读取链路。

生产本机 reader 是 [localization.mjs](scripts/lib/localization.mjs) 的 `loadRefreshLocalization`，只读 `nas:/volume1/docker/starcitizen-shared-input/localization/data/localization/chinese_(simplified)/global.ini`。云端锁定本仓 `nas-localization` commit，取同 commit 的 `source.json/global.ini.gz`，验证解压长度、SHA-256、标识/系列；原始 INI 不入 main/dist。

解析处理 BOM/CRLF/flags/首个等号，名称与英文身份分离；物品/合同/蓝图使用精确 ID、已核验别名或唯一英文标题。[official-location-source.mjs](scripts/lib/official-location-source.mjs) 与 [location-localization.mjs](scripts/lib/location-localization.mjs) 维护官方地点键、终端别名及残留审计。包选择和禁止猜译边界只见硬规则，不以包名/日期/固定 SHA 判包。

已核验合同别名优先；新载具/装备按类别和完整标识对应 `TheCollector_Recipes_Title_*`，与已占用键、菜单或精确英文证据有冲突时保留回退。通用材料蓝图池用官方蓝图名称，不拿同号实物名代替。

`Frontend_PU_Version` 只证明系列，不代表精确 build。可信旧系列可 pending/英文回退，新中文输入由原六小时任务校准；超前、PTU/EPTU、不可达或字节失败拒绝应用。测试用 `loadOfficialLocalization` 不可替代生产 reader。

## 运行与维护

启动、端口、命令副作用、发布/恢复只见 [OPERATIONS.md](OPERATIONS.md)。当前计数/缺图/远端差异只见交接正文，旧版本与测试结果只见日志，不从本 README 推断正式状态。
