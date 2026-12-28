# 维科洛运行与维护手册

这里只维护操作流程；硬规则见 [AGENTS.md](AGENTS.md)，架构见 [README.md](README.md)，实际状态见 [维科洛站相关.md](维科洛站相关.md)。以下命令是参考，不是当前任务授权。

## 开始前

在唯一仓库目录先读文档，再检查：

```bash
git status --short --branch
git diff --stat
git log -5 --oneline
git fetch origin main
git rev-list --left-right --count HEAD...origin/main
```

备份原文、必要资源和未提交 patch，确认 dirty/远端自动数据归属。只读/文档任务可以只记录远端差异，不为同步分支修改业务数据；产品实施或发布前再按授权整合。保留现有 Git、人工归档和自动备份。

## 环境与预览

三站共同采用准确Node24.18.0，以`.node-version`为权威；`.nvmrc`、package/锁文件根engines、EdgeOne和Actions须一致，先运行`npm run check:node`。EdgeOne按锁文件`npm ci --ignore-scripts`，既有Actions仍按原命令`npm ci`，二者执行脚本策略有意不同；没有必要时不重装。纯文档任务不改CI或运行环境。

先只读检查本项目相关监听和进程，复用合适服务，不停止/重启未知服务。获得启动授权后可指定本机严格端口：

```bash
node --version
npm --version
npm run dev -- --host 127.0.0.1 --port 4173 --strictPort
```

以 [vite.config.ts](vite.config.ts) 和实际 Vite 输出为准：本项目 dev/preview 默认均为 4173、严格端口；不要套用 Vite 通用默认值。端口冲突先查归属。获准构建后可显式另选端口检查生产预览：

```bash
npm run build
npm run preview -- --host 127.0.0.1 --port 4175 --strictPort
```

生产是静态 EdgeOne 站点，自动更新不依赖本机预览常驻。

## 命令及副作用

| 命令 | 职责与注意事项 |
| --- | --- |
| `npm test` | Vitest/fixture/交互回归，不等于真实上游或正式浏览器验收 |
| `npm audit` / `npm audit --omit=dev` | 在线依赖公告审计，只对本次查询有效 |
| `npm run audit:data` | 内容/来源/路径/覆盖审计，**会更新** `data/audits/content-audit.json` |
| `npm run lint:data` | Schema、唯一 LIVE 及稳定数据校验 |
| `npm run build` | TypeScript/Vite，生成或覆盖本地 dist |
| `npm run check:live-version` | 请求主源/NAS，可能取一次未知主 bundle，写检查缓存，不是完全无写入的诊断 |
| `npm run refresh:data` | 完整抓取/校验，可能备份及写稳定数据，随后限量补图 |
| `npm run refresh:data:publish-check` | **不是 dry-run**；完整刷新加强门禁，可能真实写候选、备份、图片 |
| `node scripts/refresh-data.mjs --images-only --expected-live-version "<精确 LIVE>"` | 当前 LIVE 限量补图；成功写图/映射/生成数据，也会写冷却缓存 |
| `node scripts/refresh-data.mjs --supplements --expected-live-version "<精确 LIVE>"` | 只在主源、汉化均已检查且无须全抓时使用；复查资料后补图，可能备份及写稳定数据。云端必须传清单固定的 GVY_LOCALIZATION_COMMIT |
| `npm run localization:derive` | 读生产官方输入并更新派生快照，不改 NAS 原件 |
| `npm run restore:data` | 列出已有备份；目录不存在可能报错，不建立替代来源 |
| `npm run restore:data -- <备份目录名>` | **写入恢复**五份稳定数据、自动图映射和官方派生记录，须有恢复授权 |

纯文档整理不运行抓取、写数据、安装、构建或长测；不能误把 publish-check 当只读，再混入与本批无关的辅助 API 候选。

## 产品验证与发布

1. 核对本批授权、备份、fetch 并整合远端，冻结准确候选。
2. 数据/刷新器任务在隔离副本或已备份工作区复现 publish-check，逐项审字段/稳定 ID。相同固定上游连续两次运行，第二次应无语义变化/文件重写；不得混入 PTU/EPTU、退化或格式噪声。
3. 纯视觉/品牌发布先做精确 LIVE/NAS/主源轻量检查；未变时不顺带完整抓取无关候选。数据发布仍走完整原门禁，不拿视觉例外绕过。
4. 按风险执行 `npm test`、`npm run audit:data`、`npm run lint:data`、`npm run build`、依赖审计和 `git diff --check`。已有诚实缺图/地点、大包或 Node 支持范围警告不能隐藏。
5. 浏览器检查身份、非空、无框架错误层、控制台、截图及交互。基础视口 320×568、390×844、768×1024、1440×900、1920×1080、2560×1440；补大屏/窄屏/低矮窗口及真实 80%/100%/125% 缩放。未测真机/真实缩放须记录。
6. 检查搜索/分类/清空、全部数量/单位、筛选方向/内滚动/键盘、空状态、交易→物品→照片逐层关闭与焦点、长内容到底、原比例/原像素、图片和白名单外链及备案。
   涉及联动时：检查完整与增量（含空队列）、索引错版/缺失/恢复和重复输入；物品详情分别实点「查看制作蓝图」和「任务详情」，核对制作材料或已打开的任务框、原查询保留、站内跳转和无确证时无按钮。查看 `Checked blueprint links`、`Blueprint links unavailable` 与版本提示，不以链接总数代替核验。
7. 建立明确回退标签，只提交本站必要文件；推送前再 fetch，不强推。由已有 main→EdgeOne 连接发布，不上传旧产物覆盖远端、不改 DNS/项目设置。
8. 用正式 HTML 引用的新 JS/CSS、正确 MIME/SHA、数据语义指纹和真实浏览器验证；SPA fallback 的 200 不证明图片/新构建成功，无独立云构建编号时不编造状态或耗时。
9. 当前状态只更新交接正文；开发/发布节点、实际测试/失败、标签和证据位置记 CHANGELOG。发布交付才核对同步干净；本地任务保留明确 dirty。

补充地点映射变更但LIVE/官方输入SHA未变时，按产品任务授权使用原工作流的 `force_refresh=true` 与准确 `expected_live_version` 重新应用映射，再走原审计/Schema/测试/构建/发布；不能只推映射代码就宣称旧生成资料已翻译。补充记录在Git长期保存，与云端14天数据备份/可丢弃请求缓存分开，官方可靠匹配优先的回归不能删除。

## 自动任务检查

失败先查原运行日志、可用 artifact 与对应输入提交。下一次主调度自行检查最新输入；不重跑旧提交冒充新版本验证。只有获授权的手动应急检查才会判断补发，同一 main 提交近期失败在 Audit public content 时，6 小时内不补发。需要验证完整抓取时，获授权后在 main 使用 force_refresh=true 并绑定 expected_live_version。

频率/缓存/分支职责的唯一说明见 [README 刷新链路](README.md#刷新链路与负责人)。只读核对实际运行，不用稳定数据时间代替心跳：

```bash
gh run list --workflow refresh-data.yml --limit 5
gh run list --workflow refresh-data.yml --event schedule --limit 5
gh run view <run-id> --log
```

区分自然 schedule、人工 dispatch 和手动应急补发；无候选跳过补齐工作区、构建和提交是正常 no-op。保活报错时先区分数据提交是否已完成，再查 automation-heartbeat 分支、.automation/heartbeat.txt 的时间和写入权限；读失败或冲突不得覆盖，不要强制再抓一遍。手工触发也会改变外部状态，须有相应授权，不能为文档整理补跑或加调度。

若全抓提示 `Primary recipes changed after same-LIVE review`，说明归一化结果与预审不符；检查本轮主源摘要、汉化和稳定 ID，保留已发布数据，让下一轮重新取清单。不要固定旧指纹或移用旧 input.json。若提示数量、ID、快照、自动图哈希或映射异常，核查对应源字段与同一提交的七份文件，不用重算指纹绕过校验。手动导入头像只接受完整解码的 WebP，缺失时从对应 Git 版本复核。

HEAD/GET 发布标识竞争只重新读一次清单并保持 LIVE 和汉化 SHA 不变，重试结果不写入旧发布键。检查 `supplementReview`：`pending` 是当前输入证据不足，`retained` 表示触发防退化，`updated` 是待验证候选，不能据此断言已上线。结合 `pending-live-crafting`、`missing-active-cover` 和对应合同/物品 ID 区分缺资料与图片加载故障。若 Wiki 尚未追上，保留稳定资料等后续调度；不能手动删待确认标记或把冷却缓存当完成凭证。

## 故障与恢复

保留失败日志、准确源版本/身份、哈希、缓存及差异。对“未汉化地点”先区分新增英文与已有中文异常丢失：新增可靠店名保留英文，查看 `untranslated-public-location` warning 后正常执行其余发布门禁，不循环补词表才放行；错版、损坏、无来源或既有资料退化继续失败。源/校验失败保持稳定数据；已定位过期负缓存只隔离具体文件到可恢复备份，不全清、不改系统网络或 WAF、不关门禁。

恢复先列备份、核对 JSON/归属/时间及后续自动提交，再按授权恢复。新格式必须同时具备五份生成数据、automatic-item-images.json、official-global-derived.json；图片原件另由对应 Git 版本保留。旧包缺文件时停止，依据同期 Git 在隔离目录复核，不拼接现役版本。脚本预检 LIVE、指纹、引用和图片后先保存当前七份文件并预写临时文件；中断先检查恢复前副本和 .restore-next，不盲目重复执行。旧备份可诊断，不代表旧双语包仍获准生产使用；恢复发布前核对当前有效官方输入和原门禁。脚本逐文件原子恢复，不是数据库事务。

代码/线上回滚使用正常 revert 和既有标签，不把旧整站文件盖回 main。图片关联撤销不自动删除原资产；恢复映射/快照后再核对实际资源。

## 文档专用验收

仅检查 Markdown 差异/职责、链接及锚点、当前/历史分离、代码块闭合、冻结原文 SHA、外部入口、原 dirty 保留和非文档文件/HEAD 未变。不能为补一句“已验证”运行产品长测或新部署。
