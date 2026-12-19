# 开发与发布

## 本地运行

项目使用 Node.js 26 和 npm，依赖版本由 `package-lock.json` 锁定。`npm ci` 会触发 `postinstall`，为 Electron 编译 better-sqlite3 原生模块；本机需要能运行 node-gyp 的 Python 和 C++ 构建环境。

```bash
npm ci
npm run dev
npm run typecheck
npm run build
npm start
```

Vue 3 与 TypeScript 负责界面，Electron 主进程通过固定 IPC 接口操作 SQLite 和文件。窗口启用上下文隔离、沙箱及权限限制。当前 SQLite schema 版本为 9。启动会按版本执行迁移，并拒绝打开更高版本的数据库。降级前须备份并使用兼容版本导出数据。

| 位置 | 内容 |
| --- | --- |
| `src/main/index.ts` | 窗口、IPC、系统对话框 |
| `src/main/service.ts` | SQLite、文件副本及待办规则 |
| `src/main/storage.ts` | 存储位置及数据迁移 |
| `src/preload/index.ts` | 界面可调用的接口 |
| `src/renderer` | Vue 界面及公共资源 |
| `src/shared/model.ts` | 共享类型、进度及筛选计算 |
| `tests` | 服务测试、静态检查及 Electron 回归 |
| `build` | ICO 图标及安装向导脚本 |

界面修改遵循 [DESIGN.md](../DESIGN.md)，提交约定见 [AGENT.md](../AGENT.md)。

## 项目与事项日期

数据库版本 4 在一个事务内增加项目计划开始、目标完成及事项资料截止日期。旧记录的新增字段留空，原有事项日期保持不变。日期使用本地日历字符串 `YYYY-MM-DD`，空字符串表示清除。编辑时省略字段会保留原值。界面在本地午夜和窗口重新获得焦点时刷新逾期状态。

版本 5 在事务内为项目和事项添加紧急程度。项目默认未设置，事项默认继承项目。事项可保存独立等级或未设置，也可恢复继承。排序按紧急、高、普通、低排列，未设置置后，同级保持原顺序。逾期状态独立计算。

版本 6 增加 `output_final_changes`。指定、改选或取消最终版时，在事务内校验上次选择并追加记录。最新一条记录决定最终版，旧数据默认未指定。指定及导出时使用已确认版本的保存内容，核对文件摘要。上传和恢复版本保留原指定。

版本 7 增加 `output_stage_changes`。记录按产出版本标识和内容摘要匹配，保存时检查修订号并追加新的阶段组合。同一组选择重复保存不会新增记录。旧版数据和每次上传、恢复形成的新版本均从空选择开始。阶段不会代替待办、最终版或版本标签。

版本 8 新增 `record_removals`，记录移除对象、归属及移除和恢复时间。移除与产出保存共用项目队列。恢复只结束对应的一次移除，先前单独移除的下级继续隐藏。工作空间打开时建立 `active_*` 临时视图，快照、按 ID 读取和备份核对都只处理可见记录。项目目录和占用路径仍按原表保留，改动项目或事项路径时同时更新隐藏的文件。

版本 9 在事务内重建 `record_removals`，保留原记录、顺序和唯一索引，允许 `kind='output'`。读取时隐藏单份产出、版本和只归它使用的附件。保存排队后和写入时再次校验产出可见性，避免已移除产出收到旧请求。恢复只更新对应移除记录，版本、阶段和最终版指针沿用原值。

版本 10 新增 `linear_project_links`，以工作空间 ID 和来源项目 ID 联合去重，每个本地项目只能关联一次。项目和来源记录同步提交。关联已有项目时只插入来源记录，保留原数据。来源快照包含用户选定的客户，不保存连接密钥。

版本 11 增加 `linear_project_overrides`。项目编辑保存时记录本地改过的字段。同步时同时写入已选字段、来源快照及保留标记，来源短暂与本地相同也不清除标记。

## 依赖与审计

WorkPack 通过 GitHub Release 分发安装包。保留 `build.publish: null`，防止 electron-builder 27 从 Git 远端推断自动更新源并生成 `app-update.yml`。`--publish never` 只控制上传。

`electron-builder` 固定为 `27.0.0-alpha.17`，以使用修复了已知漏洞的 `tar 8`、`minimatch 11` 和 `@electron/asar 4` 依赖线；配置已迁移到 v27 的 `fileOptions` 和 `asar.unpack`，并明确保留 `win.sign: false`。每次升级都必须通过 Windows 安装、启动和卸载检查。

构建依赖有两项定向覆盖。`@electron/rebuild` 请求的 `node-gyp 12` 使用 `13.2.0`，`app-builder-lib` 请求的 `semver ~7.7.3` 使用 `7.8.6`。直接给 `node-gyp 12` 替换 `tar 8` 会导致首次下载头文件时解压失败。`node-gyp 13` 已适配新接口。测试会检查实际加载的版本，并验证头文件的流式解压和过滤。

CI 运行 `npm ls --all --parseable` 检查依赖树，并用 `npm audit --audit-level=critical` 拦截严重漏洞。升级构建工具时，检查上游是否已支持修复版，移除不再需要的覆盖，再执行 `npm ci`、完整的 `npm audit` 和 Windows 安装测试。

## 测试

```bash
npm test
npm run test:e2e
```

`npm test` 依次运行 Vitest 和 Python `unittest`，覆盖服务行为、文档链接、设计 token、构建和安装配置。新增单元测试放在 `tests` 目录，文件名以 `.test.ts` 结尾，Vitest 会自动收集。桌面交互用例使用 `.spec.ts`，由 Playwright 单独运行。测试脚本会寻找 Python 3.9 或更高版本。单独运行 Python 检查：

```bash
python3 -m unittest discover -s tests -p 'test_*.py'
```

`npm run test:e2e` 先构建，再用 Playwright 启动真实 Electron 窗口。`playwright.config.ts` 将界面测试限定为 `*.spec.ts`，服务测试使用 `*.test.ts`。

Windows 下的导航测试在每个用例中启动一个独立的 PowerShell 进程，复用 Win32 绑定。切换窗口尺寸、侧栏或对话框后，测试会重新读取窗口位置并检查原生命中区域和窗口区域。用例结束时关闭进程。

本地运行复制路径和动效测试时，每个 Electron 进程使用独立的测试剪贴板，避免覆盖桌面内容或干扰同时运行的测试。GitHub 托管的 Windows 测试机仍会验证系统剪贴板。

`WORKPACK_TEST_DATA=<目录>` 指定隔离数据目录。测试中的项目和原件也放入临时目录，结束后清理。`tests/installed-app.spec.ts` 在设置 `WORKPACK_INSTALLED_EXE` 时验证实际程序的建库、中文路径和重启数据保留。

## 复现 README 截图

```bash
npm run build
node scripts/capture-readme.cjs
```

脚本创建 4 个演示项目、4 个事项、5 个模板和 9 个文件项。它用临时 DOCX 模拟编辑器保存草稿，通过应用接口生成产出和版本历史，再从 Electron 窗口截取工作台、项目、事项、版本菜单、待处理、模板和产出文件列表。

图片覆盖到 `docs/assets`。示例数据库、项目目录和临时原件在 `finally` 中清理；清理前验证路径属于 `Agent/Codex/artifacts` 下的专用临时目录。日常工作空间的数据继续保留。

## 品牌资源

```bash
npm run brand:sync
```

程序、安装和卸载图标共用灰色 `build/icon.ico`，包含 16px 至 256px 七种尺寸。运行窗口使用 `src/renderer/public/icon.png`，README 品牌图和 `docs/assets/social-preview.png` 使用同一灰色风格。

## 产出版本存储

Windows 开发、构建和测试会通过 `scripts/mingit.cjs` 准备固定版本的 MinGit，下载后校验 SHA-256。离线构建可用 `WORKPACK_MINGIT_ARCHIVE` 指定同一份压缩包。正式版只使用安装目录中的 `resources/mingit/cmd/git.exe`，Linux 单元测试使用 `/usr/bin/git`。

同名版本保存后，`retire-output-copy` 记录旧附件准备释放、复制及切换后的清理状态。复用原名之前校验新副本的 SHA-256，路径和清理状态在同一事务中切换。重启后只处理未被引用的旧附件记录，保留被占用的副本及来源不明的磁盘文件。

每个项目使用独立的裸仓库，版本以产出 ID 和版本号定位。保存时先校验新提交与上一版，登记待发布提交，再更新 Git 引用。SQLite 事务同时切换当前版、版本索引和已确认的提交。事务完成前中断时，启动或重试会核对待发布提交，回退本次未登记的引用，保留原稿供重试。仓库与数据库不配套时停止写入。

删除产出版本之前，主进程流式读取目标文件，比对登记的 SHA-256，并重新检查版本、草稿及上一版。移入临时路径时复查文件身份，事务提交前再次校验。重启后继续清理临时文件时，指纹变化的文件需要重新核对摘要。内容不符时保留文件和待处理记录。

## Linear 连接

主进程的 `LinearReader` 只执行预定义的 [GraphQL 读取操作](https://linear.app/developers/graphql)。每次连接需要在原生对话框确认工作空间和账号。以下操作均不会发起请求，包括启动、打开设置、切换本地工作空间及断开连接。

Windows 可选用 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) 的异步接口，保护应用数据目录中的 `linear-connection.bin`。加密不可用时只支持本次使用。IPC 仅接受固定操作，业务数据库、项目版本库、日志和备份均不保存密钥。测试使用模拟响应和临时数据目录，Windows 桌面测试会重启应用核对加密保存、离线读取和清除。

项目查询每页 20 条，按更新时间排序，关键词通过 GraphQL 变量传递。客户请求每页 50 条，限定项目 ID。主进程逐页核对工作空间及账号，忽略缺乏明确项目关系的客户。接口返回部分结果或无效游标时保留已加载的页面，重试仍用上一页返回的游标。详见 [Linear 分页](https://linear.app/developers/pagination)。

响应按解压后的字节数限制为 16 MiB。主进程先检查声明长度，再流式计数，超限时停止读取。UTF-8 在完整读取后解码，跨块中文可正常还原。请求取消和超时覆盖响应读取阶段，错误信息不包含响应正文或密钥。

确认导入时，主进程按当前连接、工作空间、项目 ID 和更新时间核对已读取的预览。客户 ID 必须来自当前项目的客户请求。快照附带简要关联，展开「Linear 来源」时再从本地数据库读取详情。来源时间精度低于一天时仅保留原始范围，不推算本地日期。

事项预览使用本地项目关联的工作空间和项目 ID，按更新时间每页读取 20 项。主进程复核返回的项目归属，过滤已归档、移至回收站或已转移的事项。请求仅包含预览所需字段，不读取评论或附件。

数据库版本 12 增加 `linear_issue_links` 表，按工作空间和事项 ID 去重。预览编号绑定当前本地工作空间、连接和项目，重新搜索、关闭或断开连接会让旧预览失效。确认时主进程只接受已预览的事项 ID、更新时间及允许修改的四个字段。主进程保留最近一页及请求游标，取消与返回同时发生时可在原位置重试。每条事项和来源在同一事务内写入，失败的记录单独回滚。备份恢复兼容版本 8 至 11，同时校验来源、所属项目和本地字段标记。

项目更新按工作空间、来源项目 ID 及已选客户 ID 精确读取。确认更新时接收本次预览编号和跟随字段列表。改选客户时，只接受本次预览中明确属于该项目的客户 ID。主进程在事务中再次比较本地字段、来源、名称冲突及日期关系。取消、预览过期及来源不可用时不会保存。变更项目显示名时不移动磁盘目录。

## 工作空间备份

`src/main/workspace-backup.ts` 只读收集活动和已移除项目的登记路径。工作空间副本由 SQLite 连接序列化，包含 WAL 中的提交。备份保留原有项目归属，库文件使用 `workspace.sqlite`，与正在使用的 `workpack-v3.sqlite` 区分。

`GitOutputStore.backupInto` 把已登记提交可达的对象写入新的裸库，核对引用并执行完整性检查。副本独立于原仓库，不复制钩子、本地配置或无关引用。备份过程中主进程阻止新的写操作，并核对数据库修订、文件指纹和 SHA-256。全部通过后再把临时目录发布为新备份。

`physicalOutputChecks` 从基础表读取受管产出，包含已移除的记录、当前文件和有独立磁盘路径的历史版本。备份时比对已复制文件的摘要，恢复时复用清单中已核验的摘要。相同路径上的每条已确认记录都要匹配。普通附件、编辑草稿、待核对记录和没有登记摘要的旧文件仍按文件清单校验。纯 Git 版本按存档检查。

`workpack-backup.json` 格式版本为 1。它记录生成时间、数据库版本、项目标识、版本库提交及每个文件的相对路径、大小和内容摘要。清单用于核对文件完整性，不能证明备份来源。备份目录必须来自可信位置。

## 从备份恢复

当前可读取 schema 8 至 11 的工作空间备份。恢复版本 8、9 时新建空的来源表，版本 10 起核对来源和关联标识，版本 11 起保留字段选择。备份清单版本必须与备份数据库一致。在新的临时目录中逐项核对大小、摘要、文件身份和相对路径。清单确认后再次核对，拒绝路径越界、目录联接和重名条目。数据库只读打开，禁用受信任的 schema。按应用创建的表结构读入数据，保留原活动时间，重建项目路径。数据库触发器、自定义编辑器路径及其他机器专用设置留在源副本中。

版本库仅导入打包对象，本机重建索引和引用，检查版本清单及内容。全部通过后发布副本，先验证可打开再原子写入当前及上一个工作空间指针。切换中途失败时保留旧指针。重新绑定草稿监视器并重新挂载工作台，避免同 ID 的记录共用旧视图。

## Windows 打包

```bash
npm run pack
npm run dist
```

`pack` 在 `release` 下生成程序目录，`dist` 生成 `WorkPack-<版本>-Setup.exe`。在 Windows 上构建，以保证 better-sqlite3 原生模块与目标系统一致。

安装向导支持安装范围、目录和桌面快捷方式选项。自动部署示例：

```text
WorkPack-<版本>-Setup.exe /S /currentuser /D=C:\Apps\WorkPack
```

`/D=` 放在最后，路径不加引号；`--no-desktop-shortcut` 跳过桌面快捷方式。静默卸载使用 `"Uninstall WorkPack.exe" /S /currentuser`，保留工作空间数据。

## CI 与发布

[CI 工作流](../.github/workflows/ci.yml) 在 PR 和 main 推送时运行。Linux 检查类型与单元测试；Windows 运行界面回归、构建安装包，再执行 `scripts/installer-smoke.ps1` 完成安装、启动、重启及卸载检查。运行截图保存为 `WorkPack-UI-evidence`，安装包保存为 `WorkPack-Setup`。

[发布工作流](../.github/workflows/release.yml) 由版本标签触发：

1. 同步更新 `package.json` 和 `package-lock.json` 的版本，验证后合入 main。
2. 在对应提交上打标签并推送，例如：

```bash
git tag v0.6.0 -a -m "WorkPack v0.6.0"
git push origin v0.6.0
```

流水线核对标签与包版本，完成 Windows 测试、构建和安装检查后创建 GitHub Release，上传安装包。发布记录使用实际完成的功能和验证结果。

## 工作台安排

工作台通过 `workbenchAgenda` 复用 `indexCalendar` 的未完成索引，选择今天或最近未来一天。数量与日历「只看未完成」一致，展示项按有效紧急程度稳定排序。日期入口重置日历筛选并定位该日，事项入口复用事项抽屉。工作台排序和展开状态由 App 持有，页面往返时保留。

## 日历搜索

日历先按项目和完成状态建立索引，再通过 `filterCalendarIndex` 匹配名称。搜索词经 Unicode 规范化和大小写转换，按空白分词后逐词匹配同一条安排。查询保存在 `CalendarView.query`，月、周及未排期共享索引，日期跳转使用匹配日期列表。

## 日历待办操作

日历复用事项抽屉的 `toggleTask`、任务接口和全局操作锁。准备文件依赖有效附件，完成状态继续由 `gaps` 和日历索引计算。任务更新触发已有活动时间记录。筛选移除事项时，清单恢复相邻事项焦点和滚动位置。

日历文件名通过 `locate` 事件传递项目、事项和文件项 ID。App 复用事项抽屉的 `drawerFocusSelector`，以 `item:` 搜索键定位文件项。返回时沿用抽屉触发控件的焦点恢复逻辑。

## 已移除记录定位

`RemovedRecords` 通过 `projectId`、`eventId` 和 `itemId` 匹配移除记录的 `targetId`。定位路径保存来源记录、搜索、类型及主区域滚动位置。恢复由现有 `restoreRecord` 流程确认并执行，快照中目标消失后返回来源。

## 全局搜索基准

使用 Node 26 在仓库根目录运行 `node scripts/run-global-search-benchmark.cjs`。传入 Git 提交号可测量该版本的搜索实现，例如 `node scripts/run-global-search-benchmark.cjs 63dcdc0`。基准使用 20 个项目、1000 个事项、4000 个文件项、4000 份产出和 8000 个版本。输出索引建立、首次查询、连续查询及空查询耗时。各项取七次测量的中位数。

基准同时测量 Vue 响应式快照的连续输入和首次查询。传入的提交号使用 7 至 40 位十六进制字符。

全局搜索在首次输入时建立扁平字段及上下文索引。索引直接读取响应式项目和产出数据，相关字段变化后重新建立索引。查询复用索引中的文本和归属信息，结果保留原导航对象。列表继续按批加载。
