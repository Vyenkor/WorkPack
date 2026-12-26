---
version: alpha
name: WorkPack
description: "Linear-inspired light desktop workspace with a compact sidebar, a rounded content surface, dense rows and indigo actions."

colors:
  primary: "#505bc7"
  primary-hover: "#454fb2"
  primary-soft: "#e8eafd"
  on-primary: "#ffffff"
  focus-ring: "#505bc7"
  canvas: "#ededee"
  surface: "#f8f8f9"
  surface-raised: "#ffffff"
  sheet-edge: "#eaeaed"
  surface-subtle: "#efeff1"
  surface-hover: "#e9e9ed"
  nav-selected: "#e1e1e2"
  sidebar: "#ededee"
  hairline: "#eeeef0"
  hairline-strong: "#c9c9d0"
  control-border: "#85858f"
  ink: "#222225"
  ink-secondary: "#424249"
  ink-muted: "#5e5e68"
  progress-complete: "#21805b"
  progress-complete-soft: "#e5f4ed"
  status-done: "#444eaf"
  status-done-soft: "#e7e9fa"
  status-pending: "#80541a"
  status-pending-soft: "#fbf1dc"
  status-na: "#595963"
  status-na-soft: "#e9e9ed"
  danger: "#a23845"
  danger-soft: "#f9e8eb"
  overlay: "rgba(34, 34, 37, 0.28)"

typography:
  page-title:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: 0
  section-title:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: 0
  card-title:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: 0
  body:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 14px
    fontWeight: 450
    lineHeight: 1.6
    letterSpacing: 0
  body-sm:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 13px
    fontWeight: 450
    lineHeight: 1.6
    letterSpacing: 0
  label:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0
  caption:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 12px
    fontWeight: 450
    lineHeight: 1.5
    letterSpacing: 0
  button:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: 0
  stat-number:
    fontFamily: "Inter Variable, SF Pro Display, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: 0
  mono:
    fontFamily: "Cascadia Mono, Consolas, monospace"
    fontSize: 13px
    fontWeight: 450
    lineHeight: 1.5
    letterSpacing: 0

rounded:
  sm: 4px
  md: 8px
  lg: 8px
  xl: 12px
  shell: 12px
  pill: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  ml: 20px
  lg: 24px
  xl: 32px
  xxl: 40px

motion:
  duration-instant: 0ms
  duration-fast-1: 80ms
  duration-fast-2: 120ms
  duration-moderate-1: 160ms
  duration-moderate-2: 220ms
  duration-slow: 280ms
  duration-data: 480ms
  duration-spin: 800ms
  ease-standard: "cubic-bezier(0.2, 0, 0, 1)"
  ease-enter: "cubic-bezier(0.23, 1, 0.32, 1)"
  ease-exit: "cubic-bezier(0.3, 0, 0.8, 0.15)"
  ease-drawer: "cubic-bezier(0.32, 0.72, 0, 1)"
  ease-hover: ease
  shift-sm: 4px
  shift-md: 8px
  shift-lg: 12px
  scale-press: "0.97"
  scale-pop: "0.97"

components:
  app-canvas:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
  divider:
    backgroundColor: "{colors.hairline}"
    height: 1px
  divider-strong:
    backgroundColor: "{colors.hairline-strong}"
    height: 1px
  control-boundary:
    backgroundColor: "{colors.control-border}"
    height: 1px
  focus-indicator:
    backgroundColor: "{colors.focus-ring}"
    rounded: "{rounded.md}"
    height: 3px
  modal-overlay:
    backgroundColor: "{colors.overlay}"
  button-disabled:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    height: 34px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 0 16px
    height: 34px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 0 16px
    height: 34px
  button-small:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    padding: 0 10px
    height: 28px
  button-danger-text:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.danger}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
  text-input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    padding: 8px 10px
    height: 34px
  text-input-focused:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  nav-item:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 4px 8px
    height: 34px
  nav-item-active:
    backgroundColor: "{colors.nav-selected}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    padding: 4px 8px
    height: 34px
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: 16px 24px
  table-header:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    padding: 8px 12px
  table-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    padding: 12px
  table-row-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
  status-done:
    backgroundColor: "{colors.status-done-soft}"
    textColor: "{colors.status-done}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: 2px 10px
  status-pending:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.status-pending}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: 2px 10px
  status-na:
    backgroundColor: "{colors.status-na-soft}"
    textColor: "{colors.status-na}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: 2px 10px
  progress-fill:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
    height: 4px
  modal:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: 24px
  toast-success:
    backgroundColor: "{colors.status-done-soft}"
    textColor: "{colors.status-done}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 12px 16px
  toast-error:
    backgroundColor: "{colors.danger-soft}"
    textColor: "{colors.danger}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 12px 16px
  banner-warning:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.status-pending}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 12px 16px
---

# WorkPack 设计规范

## Overview

以 WorkPack 的[工作台](docs/assets/workbench.png)、[项目卡片](docs/assets/projects.png)及[待处理列表](docs/assets/pending.png)为视觉基准。主界面采用灰白工作区、紧凑侧栏、无衬线文字、对齐的列表列和蓝紫色操作反馈。[Linear 设计参考](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/linear.app/DESIGN.md)用于补充控件和分隔线的规则。WorkPack 使用本机项目、事项、文件和模板数据。

## Colors

灰色 `canvas` 与 `sidebar` 包围较亮的 `surface`。各页面和事项抽屉沿用灰白色 `surface`。工作台、列表和详情卡片使用纯白 `surface-raised`，分组标题使用中性浅灰色 `surface`。蓝紫色 `primary` 用于主操作、焦点及当前资料进度。`primary-soft` 用于轻量选中状态，侧栏当前项使用 `nav-selected` 中性底，悬停使用 `surface-hover`。工作台用绿色 `progress-complete` 标记已完成的圆环和动态。蓝紫色 `status-done` 表示完成，琥珀色表示待办或路径异常，红色表示错误或删除。状态同时显示文字、图形或数值。

正文与背景对比度至少 4.5，控件边框和焦点至少 3。装饰分隔线使用更浅的 `hairline`，仅保留必要的表头与状态边界；数据行、详情统计及分区优先用间距组织。输入边界使用 `control-border`。

## Typography

使用 Linear 当前应用的字体栈，英文及数字优先使用随应用打包的 Inter Variable 4.1。后续回退依次为 SF Pro Display、Apple 系统字体、Segoe UI、Roboto、Oxygen、Ubuntu、Cantarell、Open Sans、Helvetica Neue 和 sans-serif。中文由系统选择该栈支持的 CJK 字体。中文保留默认字距。

字号采用 Linear 的应用级比例。页面标题 16px，进度数字 18px。正文、导航、页签和分区标题 14px。项目、待处理和文件库的列表文字，以及事项中的模板、附件和产出文件名统一为 13px，文件名字重 500。筛选、辅助文字和按钮 13px，标签 12px。正文默认字重 450，操作与列表名称 500，分区标题 600。各页面空状态提示统一为 13px、450 字重，行高 1.5。正文行高 1.5，进度数字采用等宽数字。长路径使用 13px 的等宽系统字体。

来源为 [Linear 应用样式](https://static.linear.app/client/assets/style-nDwjYmzh.css)及其登录页的字体声明，核对日期为 2026年11月7日。Inter 的 OFL 许可随应用保存在 `licenses/Inter-OFL.txt`。

## Layout

### 页面结构

窗口最小宽度 1050px。侧栏宽度在 192px 至 232px 之间，优先容纳导航文字和计数。顶部统一预留 44px，用于页面导航工具、当前位置和全局搜索。主面板占据剩余高度并独立滚动。左下角单独显示 `src/renderer/src/assets/workpack-logo.png` 的灰度完整标志，侧栏折叠时仅显示左侧灰度图形标。

Windows 原生窗口标题及页面标题统一为 `WorkPack`。

顶部当前位置使用与导航一致的图标和透明背景的文字面包屑，项目层级保留返回操作。侧栏选中项使用 500 字重。工作台使用收件箱图标，项目入口、列表和空状态使用立方体图标。文件库导航及其空状态使用同一文档编辑图标，参照用户提供的 Linear 图标轮廓。实际文件及打开文件夹操作分别保留文件和文件夹图标。

侧栏折叠、返回及前进工具始终与顶栏当前位置文字垂直居中对齐。折叠后内容区域扩展，工具保留在左上方，主面板左右外边距均为 8px，展开按钮持续可用。导航箭头根据本次窗口内的页面访问顺序启用。

Windows 窗口右上角保留系统按钮，搜索框在按钮左侧。弹窗和抽屉的遮罩从 44px 顶栏下方开始，拖动顶栏空白处可移动窗口，弹窗保持打开。

窗口底部预留 40px 高的公共留白区，主面板在该区域上方结束。底部标志距窗口左侧 24px，在底部区域内垂直居中；侧栏展开时展示完整 logo，折叠时仅显示左侧灰度图形标，两者使用相同的底部留白及左对齐图标位置。

品牌原图统一使用灰度资源。界面、运行窗口、任务栏、程序、安装及卸载图标保持一致；Windows ICO 保留 16px 至 256px 的七种尺寸。README 品牌图及社交预览也使用灰度版本。通过 `npm run brand:sync` 同步现有品牌资源，运行窗口读取 `src/renderer/public/icon.png`。

### 一级布局

Level 0 为窗口和灰色侧栏。Level 1 为单一浅色工作面板，`rounded.shell` 为 12px。工作台、项目、待处理、日历、文件库、客户档案和已移除共用灰白底色 `surface`（#f8f8f9）。Level 2 用纯白卡片 `surface-raised`（#ffffff）划分内容。卡片用 1px 中性外描边 `sheet-edge`（#eaeaed）和轻阴影区分层次，蓝紫色只作局部强调。

- 一张表或一个分组放在一张卡片内。组头用中性浅灰底，首尾行的悬停背景沿用卡片外侧圆角。记录少时，卡片高度随内容收缩。标题旁省略列表总数，已有汇总放在列表下方。
- 项目详情按基本信息、进度和事项分区。事项抽屉在标题上方显示所属项目，下方显示日期和经办人，文件项各自成组。保留整行打开、菜单操作和关闭后返回原位置的行为。
- 日历网格与右侧清单各用一张卡片，中间以留白分隔。表格、日历与抽屉内的菜单应能完整展开，圆角不得裁切菜单或键盘焦点环。

常规卡片左右留白 20px。待处理和文件库的首列表头、分组名、文件图标或复选框从卡片左侧向内 20px 对齐。拖动列宽或出现滚动条时，表头和数据列仍须对齐。日历紧凑网格和侧边清单独立留白。

### 间距

间距按 4px 栅格使用 `xxs`、`xs`、`sm`、`md`、`ml`、`lg`、`xl`、`xxl`。空状态使用小图标、简短状态和必要操作。

### 工具栏

项目列表、文件库中的模板和产出列表、待处理和已移除记录的搜索框按空白分词，忽略大小写和全半角差异。同一条记录的不同字段可分别命中关键词，全部命中才显示。

- 第一行放页面标题和主要操作。标题区高 36px，主要操作靠右。详情页把更多菜单放在编辑按钮左侧。
- 第二行从左到右排列搜索框和筛选控件，间距 8px，高 34px。搜索框宽 320px，窗口宽度不超过 1180px 时收至 264px。常用下拉框和项目状态分段控件宽 160px。空间不足时按原顺序换行，紧凑行内操作高 28px。

| 页面 | 搜索框之后 | 表头或内容区 |
| --- | --- | --- |
| 项目 | 完成状态、目标日期、有可排序数据时显示排序 | 卡片与列表共用客户和负责人筛选，切换视图保留条件 |
| 待处理 | 分组方式、更多筛选 | 事项、项目、待办状态、经办人、资料截止。分组字段移到「更多筛选」 |
| 日历 | 日期类型、项目、只看未完成 | 月份导航、视图切换和新建事项留在第一行 |
| 文件库 | 右侧放「草稿箱」「模板文件」「产出文件」页签 | 草稿按项目筛选，模板按分类和状态筛选，产出按项目、事项、当前版本和更新时间筛选 |
| 客户档案 | 详情右侧放「项目」「资料」「历史记录」页签 | 客户列表与三个页签各自保留表头筛选 |
| 已移除 | 记录类型 | 按「今天」「更早」组织记录，保留恢复操作 |

### 表头筛选与清除

- 能对应到列的条件优先放进表头。仅给可筛选或可排序的表头加下拉箭头。选中后用当前值替换列名，旁边提供独立的 ×，工具栏不重复显示标签。保留原列名的无障碍说明。无匹配结果时仍可调整表头。
- 表头的悬停和选中底色贴合文字、箭头和清除按钮，左右各留 8px，常规高度 28px。工具栏下拉框的选中值保持单行，超长时显示省略号，悬停可看全名。列表底部的数量和恢复按钮垂直居中，间隔 12px。
- 搜索框的 × 只清除关键词，普通下拉框和表头的 × 只清除对应条件，操作后焦点回到原控件。分段按钮和复选框沿用直接切换。待处理的「更多筛选」旁的 × 一次清除其中的条件。
- 两个及以上条件生效时，在筛选行末尾显示带漏斗图标的「清除筛选」。预留位置，淡入 120ms、淡出 80ms。清除后聚焦搜索框，保留排序、列宽、分组、日历日期及视图。
- 待处理默认显示全部。选择「未完成」或「已完成」计作一个条件，清除状态或清除全部筛选后显示全部状态。退出工作台快捷筛选时恢复之前的普通列表。

### 文件库

「草稿箱」放在首个页签。有草稿时，侧栏「文件库」右侧显示数量。点击数字直达草稿箱。数字按钮可单独聚焦，与文件库一起移动。保存最后一份草稿后隐藏数字，焦点回到搜索框。

- 产出保存遇到空间不足时，错误提示显示写入位置、可用容量和已知最低缺口。版本库增量在实际写入时判断。

产出名称下方提供「版本历史」展开按钮，一次展开一份产出。历史按版本号倒序显示原文件名、创建时间、版本说明及当前版和最终版标记。搜索命中旧文件名时标明匹配版本，展开后突出对应条目。每版提供只读打开和导出，沿用版本可用性校验。展开不改变列表选择或筛选。长文件名可换行，表格在内容区内滚动。

文件库的版本历史和事项的版本行均提供「技术信息」。默认收起，展开后显示原文件名、不同的保存文件名、Git 提交 ID 和 SHA-256。提交 ID 与摘要可分别复制，复制结果在原位提示。缺少记录时显示对应状态。长标识在内容区内换行，展开和复制均可用键盘操作。

模板和产出使用独立页签，保留各自的筛选和分组。产出列表显示当前版本及本地更新时间，时间采用等宽数字。更新时间范围按本地自然日包含首尾，任一端可留空。

「模板文件」通过「分类」和「状态」表头菜单筛选，可与关键词搜索组合使用。选中的分类名和状态直接替换对应的表头文字，工具栏不重复显示。状态选项包括全部状态、有失效文件、未导入文件和全部可用。选择「全部状态」后，表头恢复为「状态」，保留分类和关键词。「未分类」计为一个筛选条件。无结果时仍可在表头和搜索框清除条件。混合文件显示「部分失效」，并在失效文件名旁标记状态。切换页签保留模板筛选，进入模板页或窗口重新获得焦点时更新文件状态。

产出列表将「更新时间」的快捷范围、起止日期和排序放在同一菜单。开始日期晚于结束日期时，在输入框旁提示。客户信息在项目详情查看。版本行展示版本号及当前版、最终版标记，省去阶段字段。

### 表格与列表

项目页默认显示卡片，右上角可切换列表。本机记住视图。卡片显示项目、客户、负责人、计划日期和待办进度，底边显示进度条。列表按名称、客户、负责人、事项数、进度和操作对齐。「名称」表头可按拼音和数字升序或降序排列，与按目标日期、紧急程度排序互斥。

待处理按文件列出事项、项目、待办状态、经办人和资料截止日期。用圆环和百分比概括待办，完成时显示对勾和「待办已完成」。具体待办在事项抽屉中查看。完成状态统一从表头切换，页面不再另设状态页签或统计卡片。「文件」表头支持名称升序和降序，分组时只改变组内顺序。

按项目、事项、经办人或截止日分组时，组头吸顶并取代对应列。例如按项目分组后，在「更多筛选」里选具体项目。取消分组后恢复项目列及其筛选。同名项目补充客户，仍重名时附加编号。已过截止日且仍有资料缺口时，在日期下方用琥珀色标记「已逾期」。长文本可换行，文件库表格可在内容区内部横向滚动。

待处理按截止日分组时，资料截止日期从早到晚排列，未设截止放在最后，组内默认保留原顺序。今天标记「今天到期」，过去日期仍有资料缺口时标记「已逾期」。分组选择随工作空间偏好保存。

截止日组标题中的日期可打开日历，定位对应日期并筛选资料截止。已选择的项目范围随跳转带入。日期格继续展示该项目当天的截止安排，右侧先列出所选分组中的文件，保留原序号。「查看同日截止」展开同日其他文件和事项。切换日期或筛选后退出分组。未设截止组保留文字标题。返回时恢复该次待处理的筛选、分组和滚动位置，焦点回到日期。

### 项目归档

项目标题旁设「当前」「已归档」页签，各自保留搜索和筛选。归档时间用存档盒图标和日期表示，悬停显示时间。项目菜单提供归档与取消归档。确认后，焦点回到相邻项目、当前页签或详情菜单。工作台、待处理和日历只显示当前项目。搜索、文件库、草稿箱和详情保留归档标记。

### 客户档案

客户档案的项目、资料和历史记录沿用文件库的分段控件与搜索框。行高至少 48px，整行可点，右侧用箭头提示跳转。编辑和删除用图标，关联项目的客户隐藏删除按钮。

表头菜单显示切换后的匹配数量，按全部结果统计。资料选定项目后，事项菜单只列出该项目的事项。重名时补充日期或短编号。切换页签、进入详情再返回，保留各自的筛选和已加载行数。

### 项目与事项日期

项目列表在名称下方显示目标日期，未设目标时显示计划开始日期。客户名称保留完整悬停提示。工作台显示仍有资料缺口且最早到期的事项及截止日期。项目多于一个且至少有一个设了目标日期或紧急程度时，在目标日期筛选后显示排序选择器，未设置日期的记录排在末尾。逾期用琥珀色和「已逾期」文字共同标记。

项目列表的「目标日期」选择器支持全部、已逾期、今天、未来7天和未设置。逾期沿用项目资料缺口规则，未来7天从明天至第7天。筛选只使用目标日期，计划开始日期独立显示。搜索、完成状态和日期筛选共同生效，从项目详情返回列表时保留条件。清除筛选保留排序选择。日期按本地自然日更新，窗口重新获得焦点时刷新。

### 紧急程度展示

待处理的「紧急程度」筛选按事项有效等级匹配，继承项目时使用项目等级。筛选项另提供「继承项目」和「独立设置」以区分来源。未设置等级包含继承后未设置和独立设置为未设置的事项。客户和紧急程度放在「更多筛选」里，收起时显示已选条件。窗口较窄时，工具栏按可用宽度换行。普通筛选随工作空间保存，工作台快捷筛选保持独立。

项目列表和详情在名称旁显示紧急程度标签，工作台将标签放在卡片右上角。未设置等级时隐藏标签。工作台和项目页只在事项单独设置等级时显示该等级。事项抽屉仅显示高和紧急两个等级，编辑时可查看和修改继承方式。排序菜单沿用日期排序控件，未设置置后，同级保持原顺序。逾期使用独立的状态颜色。工作台优先显示离截止日期最近的缺资料事项。没有截止日期时，显示独立设置为高或紧急且仍有资料缺口的事项。

### 日历

- 项目详情的「项目操作」提供「在日历中查看」。进入时按项目编号筛选，优先聚焦实际事项日期，未排期事项进入未排期。项目没有事项时，定位今天或未来最近的计划节点，其次定位最近的过去节点。项目没有日期时定位今天。返回保留原项目详情及此前的日历状态。
- 默认选中今天，过零点时随本地日期更新。手动选择、工作台和项目定位、改期后的具体日期保持选中，跨日只更新今天标记和逾期状态。点击「今天」恢复自动跟随。
- 日历默认在待处理和文件库之间。月历从周一开始，固定六行，切换月份时保持高度。今天用实心强调色圆点，选中日期用浅底和内描边，跨月日期降低对比度。
- 日期格按可用高度显示一到三条摘要，多条安排保留总数。琥珀色标识资料截止，蓝色标识事项日期，灰色标识项目计划，绿色标识完成。右侧清单用文字标明日期类型和逾期状态。
- 截止日已过且未添加文件项时，月列表和当日清单用次要文字提示「已过截止日，尚未添加文件项」。资料逾期按实际文件缺口统计。
- 月历选中日期用 8px 圆角和 2px 主色内描边标识，格内只显示安排名称和数量。月、周和列表的日期悬停提示最多展示五项安排，每项最多显示两个文件和每个文件两项缺口。空事项显示尚未添加文件项。
- 右上角的「新建事项」沿用现有事项表单，带入选中的日期和项目。未排期视图新建时不预填日期。没有项目时显示「新建项目」。保存后打开事项抽屉，关闭时焦点回到新事项。
- 右侧「当日安排」和「未排期」共用一列，清单独立滚动。日历与清单之间以留白分隔。事项打开原有抽屉，项目计划进入项目详情。返回时保留选中日期、项目和完成状态筛选。
- 月、周视图共用工具栏、筛选和右侧清单。周视图从周一到周日，每天一行，按可用宽度显示项目、经办人和文件待办摘要。日期或事项过多时保留当天总数，选中后在右侧查看完整内容。周视图用方向键逐日移动，PageUp 和 PageDown 按周翻页。
- 每个文件项的待办每次展开 12 条。「准备文件」排在第一条，搜索时优先显示命中更多关键词的待办。新添的待办若在展开范围外，临时显示在准备文件之后。按钮显示剩余条数，展开后焦点移到下一批的首条待办。
- 右侧清单将事项入口与文件待办分开。文件名下显示可键盘操作的复选框，准备文件需已有附件。勾选或撤销导致事项重新排序时，滚动清单使焦点复选框保持可见。完成后从未完成清单移除时，焦点移到相邻事项，清单保留阅读位置。
- 月、周和列表视图共用清单展开状态。每批显示 20 项安排，每个事项每批展示 12 个文件项。展开后焦点落在新增内容的首行。待办完成导致事项移动到后续批次时，自动展开到该事项并保留键盘焦点。
- 无文件项的事项在状态文字旁显示「添加文件项」，复用现有文件表单。取消后焦点返回按钮，保存后焦点移到新文件项。按钮可换行，保持清单滚动位置。
- 文件名旁提供紧凑的加号按钮，使用现有添加待办表单。按钮支持键盘焦点，同名文件的按钮名称包含原序号。关闭表单后焦点返回该按钮。
- 月历只占一个 Tab 停靠点。方向键逐日或逐周移动，Home 和 End 到周一和周日，PageUp 和 PageDown 切换月份，按住 Shift 跨年。键盘切换和减少动态效果模式直接呈现结果。
- 日历首行保留日期导航、视图切换和新建按钮。第二行从左到右依次排列搜索框、日期类型、项目和「只看未完成」。日历搜索支持事项、项目、客户、经办人、文件、待办和附件名称。搜索与项目、未完成筛选组合，月、周及未排期共用结果。输入时保留当前日期和焦点，清单滚动到顶部，日程跳转只经过匹配日期。清除搜索恢复当前筛选下的日历，输入期间不播放切换动效。
- 已导入事项的 Linear 编号参与全局搜索、日历和待处理搜索。全局搜索仅在包含完整编号的组合查询中匹配编号与本地字段，普通查询的关键词需全部命中同一字段。日历和待处理显示编号来源，便于区分同名记录。

- 文件名作为独立按钮打开事项并聚焦对应文件项。同名文件项显示事项内序号，便于区分。关闭抽屉后恢复文件名焦点。

- 文件、待办和附件命中时，右侧清单优先列出匹配文件项，其余文件项随后显示。序号沿用原清单。项目、事项和经办人已满足全部搜索词时，文件项保持原序。
- 有效产出的显示名称参与日历搜索。命中时显示产出名称和所属文件项，文件项按原序优先展示。已移除产出不参与搜索。
- 未排期事项提供独立的「安排日期」按钮，复用事项编辑表单。仅预填用户选中的日期。保存后定位事项日期并打开清单，保留仍能匹配的筛选。取消时恢复原按钮焦点。
- 当日安排按项目、事项和日期分行显示。连续的同项目事项共用项目名和紧急程度标签，事项名旁显示经办人。点项目名打开项目详情，点事项名打开事项抽屉。事项只显示独立设置的紧急程度。
- 同一天同一项目有事项时，日历只列事项，项目节点不重复计数。只有项目计划时显示项目名、日期类型和具体日期。单独筛选「项目开始」或「目标完成」仍可查看所有匹配的项目节点。
- 事项下方展示事项日期和资料截止日，截止日用琥珀色。两个日期并排显示，宽度不足时换行，同日只显示一次。点击「改期」调整日期，有两个日期时先选择要调整的字段。按日期类型筛选后只调整所选类型。确认后定位新日期，取消保留清单位置，焦点回到「改期」。
- 日期类型筛选作用于月、周、列表和右侧清单。进入未排期时恢复全部类型。新建事项优先预填所选事项日期或截止日期，项目节点筛选下保存事项后切回全部类型。

- 列表视图按月列出有安排的日期，每日展示总数和前三项安排。同一项目的事项下方只显示一次蓝色立方体和项目名。独立的项目计划在项目图标前显示日期类型。选中日期后，在右侧「当日安排」查看文件和处理待办，清单每次展示二十项，可继续加载。搜索、项目、日期类型和完成状态沿用现有筛选。列表用方向键、Home、End 和翻页键导航。

### 行高与垂直密度

项目行至少 48px，文件模板行至少 46px。待处理和事项行随名称、状态及附件内容展开。控件点击区域至少 28px，长标签和错误信息保留足够垂直空间。

### 主次信息

项目和文件名称优先，其次为归属、状态与进度。用户录入的备注、路径失效及迁移信息在相关页面展示。

## Elevation & Depth

卡片使用 1px 的 `sheet-edge` 外描边和中性灰轻阴影。悬停可点击的项目或事项卡片时阴影加深。弹窗、抽屉和下拉菜单使用浮层阴影。打开模态交互时隔离背景，浮层保持在视口内。

## Shapes

按钮、输入框及选中导航采用 8px 圆角。内容面板、菜单和弹窗为 12px。事项抽屉左侧为 12px 圆角，贴窗的右侧为直角。状态标签采用 4px 圆角。进度条和头像使用圆角端点。

## Components

- 工作台有当天或未来未完成安排时，在项目进度上方用一行展示最近日期、总数及最多两项安排。先筛选未完成记录，同一项目同一天有事项时只列事项，再计数和排序。点击日期查看当天全部未完成安排，点击事项打开清单。没有相应安排时收起整行。
- 产出保存中断且自动恢复未完成时，工作台在近期安排上方按项目列出原路径和「重试恢复」。沿用现有警示条，项目名可换行，长路径悬停显示全名。成功后移除该项目的提示，失败时保留入口与键盘焦点。
- 待办概览标题旁在存在逾期文件时显示「已逾期」数量入口。点击进入临时待处理筛选，关闭入口后恢复原筛选。数量按仍有缺口的文件去重。
- 未排期的未完成事项单独显示数量和最多两条摘要。点击数量进入日历未排期清单，点击名称打开事项。没有未排期事项时收起该入口。
- 工作台优先展示进行中的项目，每行最多四张，超过两行可展开。卡片顶部左侧显示项目名，右侧显示紧急程度。下方左侧的 60px 圆环用 14px 等宽数字显示待办进度。悬停圆环或键盘聚焦卡片时显示完成数与总数，超过五个字符时保留百分比，完整计数可通过悬停提示或读屏获取。无待办时环内显示短横线。已完成项目用绿色圆环和对勾。
- 圆环右侧显示需跟进的事项和日期，无重点事项时显示待办完成数。项目目标与资料截止同日且逾期状态一致时，只显示一次「截止」，悬停可查看日期含义。今天、明天截止的事项用琥珀色提醒，逾期时加注「已逾期」。工作台卡片和项目详情顶部的日期在当年省略年份，跨年保留年份。点击卡片进入项目详情。
- 工作台下方左侧展示最近六条动态，右侧按待办分类汇总文件数，点击分类进入临时筛选。待处理事项的项目列只显示蓝色立方体图标和项目名称，点击整行打开关联事项并定位对应文件项。从工作台待办分类进入时，优先定位匹配的待办或失效附件。关闭抽屉后焦点回到原行或相邻记录。
- 项目和事项的百分比按待办计算。存在失效附件时，在进度附近显示琥珀色警告图标及失效份数，事项仍标为未完成。没有失效附件时隐藏提示。提示不提供独立按钮，保留卡片原有操作。
- 项目和待处理行悬停时显示浅色背景。待处理分组标题和首尾行沿用卡片外侧圆角。项目详情顶部路径保留蓝色立方体。首行左侧显示项目名称和紧急程度，右侧依次为「打开项目文件夹」、项目操作和「编辑项目」。第二行显示头像、负责人、客户、联系人及计划日期，空间不足时换行。起止日期齐全时显示「项目计划」及日期范围，只有一项时标「开始」或「目标」。顶部保留待办进度与文件清单数。事项卡片、抽屉与日历共用日期标签，同日显示「事项及截止」。
- 事项搜索使用现有搜索框，匹配事项名称、Linear 编号、经办人、文件项和待办。多个关键词共同匹配，排序保持当前选择。切换项目清空搜索，定位未匹配事项或导入未匹配事项后清除搜索。无匹配时提供清除入口。
- 工作区菜单宽 184px，与工作空间按钮左对齐，间隔 4px，显示 News、许可说明和设置。点击 News 打开更新动态弹窗，可查看本次更新、展开历史版本或访问项目与下载页面。按 Esc 关闭弹窗，焦点回到工作空间按钮。当前导航通过 `aria-current` 和中性色背景标识。
- 发现新版本时，工作空间和 News 旁显示 8px 主色圆点。News 展示更新说明、下载进度和重启按钮。「设置 → 软件更新」提供手动检查、启动检查、自动下载、退出安装和预发布开关。后台检查不打断编辑，更新失败时在面板内显示重试入口。
- 项目及文件库把编辑、导入和删除收进更多菜单。删除、移除和恢复操作在应用内确认，说明本机文件的处理方式。默认聚焦「取消」，按 Esc 返回原操作位置。
- 详情和事项抽屉使用紧凑标题、状态和分组行。六类表单保持一致的标题、关闭、字段和提交区域。
- 文件库使用文件图标及主色区分模板文件。存储设置保留必要的路径与迁移信息。
- 设置的「Linear」页签沿用等高输入框与按钮。个人密钥使用密码框，提交后清空。原生确认框列出账号和工作空间，默认取消。连接后显示工作空间、账号及本机记忆状态，失败原因在操作区内显示。
- 从 Linear 连接进入项目预览时，列表和项目详情复用设置内容区。项目行显示名称、负责人、来源状态及目标日期。详情按原精度显示日期，关联客户按来源编号去重。同名项补充编号尾段。返回列表后焦点回到原项目。
- 导入项目时在预览区展示两列紧凑表单。日期范围提示紧跟日期框。同名项目可改名或关联，关联前显示本地路径。取消回到预览，焦点回到「导入项目」。项目页的来源信息默认收起。
- 「预览更新」在原位置展示字段、当前值、来源值和跟随复选框。来源缺失、日期精度差异等说明紧随对应字段。取消和保存后焦点返回预览按钮。
- 关联项目在「新建事项」旁提供「Linear 事项」。预览窗口宽度上限 720px，用小号正文按编号、标题、状态及截止日期排列。展开内容在行内显示，长说明和链接可换行、可选中。
- 事项勾选与行内展开各用独立控件。核对时按编号分组，在同一行显示名称、经办人、资料截止日期和紧急程度。列表内部滚动，保留底部操作。导入后按项说明结果，失败可重试。
- 项目来源详情底部的「事项导入记录」默认收起。按时间倒序列出新增、跳过和失败数量，展开后按两列显示来源编号与标题、结果与原因。内容可选中和换行，加载更早记录时焦点进入新加载的第一批。
- 事项卡片显示来源编号。清单标题下可展开「Linear 来源」，按标签与内容两列展示上次读取的来源值和本地另填字段。
- 事项与项目的「预览更新」沿用来源区宽度，按字段、当前值、来源值和勾选框排成四列。清空字段、继承紧急程度或字数超限的影响写在对应来源值下方。来源说明有变化时可就地展开查看，确认或取消后焦点回到预览按钮。
- 工作空间备份放在存储位置下方。标题与操作按钮同行，说明包含范围和未加密提示。创建期间显示当前步骤及取消按钮，成功后列出项目数、文件数和可复制的路径。失败原因在操作区内显示并允许换行。
- 「从备份恢复」与「创建备份」并排。原生确认框列出备份时间、项目数、来源和副本存放位置，默认选择取消。切换后回到工作台，清空上一个工作空间的页面历史。存储设置保留上一个工作空间的路径和切回按钮。
- 备份发布及恢复切换前，按项目和物理路径核对已确认产出的登记摘要，包含已移除记录和有独立文件的历史版本。相同路径的每条记录分别校验。纯版本库历史通过版本库校验，普通附件及草稿按备份文件摘要校验。
- 存储设置的迁移提示与上方存储行等宽，内边距 8px × 12px，标题 13px，说明 12px。常驻原数据保留提示，展开「如何迁回原目录？」查看备份和移走数据库文件的步骤。
- Toast 成功三秒消失，错误持续到关闭或下次操作。

## Interaction Patterns

- **页面导航**（已实现）：返回与前进保留文件库页签、具体项目和客户档案，支持 Alt+← 与 Alt+→。返回后进入其他页面会开始新的前进分支，已删除的项目从可返回目标中跳过。抽屉和表单打开期间背景工具不可操作，当前页筛选状态保留。
- **侧栏排序**：七个入口均可拖动，悬停显示六点手柄。上下移动 5px 后浮起，蓝线提示放置位置，相邻行在 160ms 内让位，松手后用 120ms 落位。减少或关闭动效时直接换位。按 Esc 或在侧栏外松手取消。点击手柄或右键可上移、下移、恢复默认顺序。键盘聚焦后用 Alt+↑ 和 Alt+↓ 调整。顺序按本机工作空间保存，不切换页面。排序及恢复默认后提供 5 秒撤销。
- **侧边抽屉**（已实现）最大宽度 720px，可在工作台、项目详情、待处理、日历、文件库的草稿箱和客户档案就地打开。Tab 在抽屉内循环，Esc 返回，背景使用 inert。操作进行中，Esc、返回按钮及遮罩均保留抽屉。关闭后聚焦原触发控件或相邻记录。有未保存修改时，关闭前需要确认。替换抽屉中的事项或离开页面前同样确认，同一事项不重复提示；项目来源与事项来源同时有修改时只确认一次。未保存修改的确认使用原生对话框列出具体丢弃内容，默认保留修改。
- **表单**（已实现）：初始焦点落在首个输入框，Tab 循环；关闭恢复原焦点；保存中不重复提交或关闭。下拉选择器展开时，Esc 先收起下拉层，再次 Esc 才处理弹窗关闭。
- **全局搜索**（已实现）：输入提示及无障碍名称为“搜索项目或任意内容”。Ctrl+K 聚焦搜索，多个关键词以空白分隔，匹配时统一全半角和大小写，结果按原文高亮。结果显示类型、所属项目与事项及命中字段。默认选中首条，方向键选择，Enter 或点击定位，Esc 和点击外部收起。输入法合成时 Enter 保留给输入法。长列表分批显示，读屏可获取总数和每一项的位置。定位文件项、附件或待办时，事项抽屉滚动到目标行并显示焦点。产出版本按原文件名、产出名和版本标签匹配，显示版本号、当前版和最终版标记及文件状态。关联附件合并为产出结果。定位版本保留当前页面筛选，关闭抽屉后焦点回到搜索框。未匹配时按 Enter 显示错误。
- **待处理状态**（已实现）：首次进入及清除全部筛选时显示全部文件。完成状态收进表头，点击 × 取消该列筛选，显示所有文件项。每份文件显示待办进度圆环，完成后显示对勾。无待办的文件显示「暂无待办」，附件失效优先提示。用户主动选择的筛选、分组在本机持久化，清除不重置分组。侧栏角标始终只计有缺口的文件。工作台分类快捷筛选随页面历史恢复，退出分类或从侧栏进入待处理时恢复普通视图。
- **文件库**（已实现）：搜索框在左，页签在右。首次打开显示「模板文件」，各页签保留自己的筛选条件。顶部路径显示「文件库」和当前页签。模板名称和状态表头支持单列排序，分类和状态菜单显示其他筛选条件下的数量。默认按分类名称拼音升序排列，未分类置底，同分类保留原序。点击分类标签可直接筛选，选中分类名替换「分类」表头，菜单下方提供重命名和删除。模板支持编辑、导入导出及移除记录。附件失效时禁用导出。产出文件可按产出名称、原文件名、项目、客户或事项搜索。项目、客户和事项可与文件名组合搜索。多个文件名关键词须命中同一版，产出显示名与旧文件名重合的词仍参与版本匹配。命中历史文件名时，在产出名称下方显示匹配的版本和文件名，打开和编辑操作仍指向当前版本。产出表头支持按项目、事项、当前版本及更新时间筛选，产出名称、项目、事项和更新时间可排序。分组可选项目、事项或不分组。分组标题横跨列表，显示分组名称和文件数。切换页签和清除筛选都保留分组选择。
- **列表列宽**（已实现）：表头平时不显示竖线。每列右侧 8px 留给拖动手柄，与表头按钮分开，下一列从左边缘即可点击。鼠标进入拖动区域时光标立即变化，稍停后淡入一条短线。拖动时短线加深，只有当前列跟随鼠标调整宽度。按 Esc 可取消拖动。用 Tab 聚焦边界时立即显示短线和焦点环，左右方向键可微调列宽。模板文件、产出文件和待处理按工作空间分别记住列宽，表格下方的「恢复默认列宽」可回到随窗口调整的布局。
- **路径**（已实现）在项目详情、草稿卡片和已定位的编辑器旁提供打开文件夹入口。项目操作中的「查看保留稿件」按修改时间从近到远排列，显示文件名、修改时间、大小和子目录，隐藏内部会话编号。存储设置可复制完整路径，使用原生选择器更改存储位置。迁回旧目录前需备份并移走旧数据库。
- **更多菜单**（已实现）：键盘打开后聚焦首个可用操作，方向键移动，Esc 返回触发按钮，点击外部关闭。

文件清单有多个文件项时才显示批量展开和折叠图标，按当前状态提供可用方向。文件库的当前版本列只显示一次版本号，自定义名与版本号并列。已指定最终版时，若与当前版本相同则只补充「最终版」，否则单列最终版编号。模板名称与文件名仅相差扩展名时，模板文件列只写扩展名，悬停可查看完整路径。

事项抽屉顶部用项目图标标明归属。同行显示紧急程度、编辑、更多操作和关闭按钮。事项名称单独成行，下一行用图标标明经办人和资料截止日期，完整客户信息可悬停项目名查看。

事项中的产出版本按版本号显示。打开版本时提供只读副本。已确认版本的更多菜单提供“导出此版本”，默认文件名包含项目、事项、原文件名和版本号，与批量导出共用安全命名规则。用户可修改保存名称，导出副本保留所选版本的原格式。当前版本和历史记录保持不变。历史版本的更多菜单提供“恢复为新版本”，确认后追加版本并保留原有历史。事项和文件库在新版本的次要信息中显示“从 V3 恢复”等来源说明，使用本次选中的版本号。界面显示版本号和文件名，存储细节由应用管理。

「添加产出文件」保留直接新增和上传新版本的入口。「填写版本信息并上传」打开紧凑弹窗，归属选项显示产出名、实际文件名及当前版次。新增产出时可填写显示名称，默认沿用文件名。选择已有产出后隐藏名称输入框，保留该产出的名称。仅列出未完成的待办，默认不勾选。填写名称、版本说明、操作人或选中任意一项即可上传。版本说明可换行，最多 500 个字符。操作人选填，最多 100 个字符。事项清单和文件库历史以次要文字显示每版的操作人和说明。说明超过 100 个字符或 3 行时收起，点击「版本说明」或用键盘展开。待办和版本在文件保存成功时一并提交。取消或保存失败时保留原状。最终版单独指定。

指定最终版后，文件名下方用绿色小字标明对应版本。若当前版和最终版不同，当前版旁同时列出两个版本号。文件库的更多筛选可按是否已指定最终版筛选。导出当前版和导出最终版是两个独立操作，均保留所选版本的原有格式。

产出列表提供逐项勾选和全选当前结果，显示已选份数。筛选隐藏的产出立即取消选择。批量导出弹窗要求选择当前版或已指定最终版，列出每份产出的项目、事项及版本。选择目标文件夹后逐项展示结果，保留原格式和内容，同名文件自动加序号。弹窗沿用现有焦点管理和减少动效设置。

产出列表首批显示 30 份，按分组顺序继续显示。分组标题始终显示该组的完整份数。筛选和分组变化后回到首批；返回文件库时保留已展开的批次、勾选、滚动位置和最近聚焦的产出控件。全选覆盖全部筛选结果。

## Motion

动效用于说明空间关系、状态变化和操作结果，不做装饰。参考 [Fluent 2](https://fluent2.microsoft.design/motion)、[Material 3](https://m3.material.io/styles/motion/easing-and-duration/tokens-specs)、[Carbon](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview) 的令牌，以及 Linear 设计工程实践（[Emil Kowalski](https://emilkowal.ski/ui/you-dont-need-animations)）。核对日期为 2026年12月14日。令牌统一定义在 `src/renderer/src/motion.css`，组件只引用 `--motion-*` 变量。

### 原则

- 越高频越克制：行悬停、搜索输入、键盘快捷键（Alt+←/→、Ctrl+K、方向键）不做动画。
- 进入用减速曲线 `ease-enter`，离开用加速曲线 `ease-exit`，离开时长约为进入的 65%–70%。界面不使用 ease-in 起步。
- 常规动效不超过 `duration-moderate-2`；抽屉和侧栏可用 `duration-slow`；只有进度与数字使用 `duration-data`。
- 位移只用 `shift-sm`、`shift-md`、`shift-lg`，缩放不低于 0.96，不从 `scale(0)` 开始。
- 动画可打断，状态变化优先用 CSS transition。焦点移动和 `inert` 在动画开始时立即生效，不等动画结束。
- 只动画 `transform` 与 `opacity`；高度动画仅限小容器。不直接动画 `width`、`backdrop-filter` 或大量行的 `box-shadow`。

### 令牌用途

| 令牌 | 用途 |
|---|---|
| `duration-instant` | 行悬停、键盘操作、搜索输入 |
| `duration-fast-1` | 按压缩放，导航悬停 |
| `duration-fast-2` | 颜色与背景，焦点光晕，复选框，图标切换 |
| `duration-moderate-1` | 菜单、下拉弹层，标签指示条，各类离开动画 |
| `duration-moderate-2` | 弹窗进入，页面进入，展开收起 |
| `duration-slow` | 抽屉进入，侧栏折叠 |
| `duration-data` | 进度条填充，数字滚动 |
| `duration-spin` | 页面与按钮加载圈旋转一周 |

`ease-standard` 用于始终可见的位置或尺寸变化，`ease-drawer` 用于抽屉，`ease-hover` 用于悬停变色。

### 控件（P0，已实现）

- 按钮：背景和文字颜色 `duration-fast-2`；按下时仅缩放内部图标和标签至 `scale-press`，时长 `duration-fast-1`，按钮点击范围保持固定；禁用态无动画。
- 输入框、文本域、下拉框：边框和 3px 柔和光晕 `duration-fast-2`；键盘焦点 `outline` 立即出现。
- 下拉弹层：淡入、上移 `shift-sm`、从 `scale-pop` 放大，`duration-moderate-1`；关闭只淡出，`duration-fast-2` 以内。箭头旋转 `duration-moderate-1`。选项悬停无动画。

### 侧栏导航图标（已实现）

五个主导航图标各有两种形态，由按钮的 `aria-current="page"` 切换，绘制在 `src/renderer/src/components/NavIcon.vue`，状态与过渡定义在 `motion.css`。

| 入口 | 未选中（关闭） | 选中（打开） | 切换过渡 |
|---|---|---|---|
| 工作台 | 空收件箱线框 | 托盘浅色填充，一封信从托盘口升起 | 信件上移 6px，被托盘口裁切 |
| 项目 | 闭合立方体线框 | 正面浅色填充，顶部两片盒盖向外翻开 | 盒盖路径 `d` 变形 |
| 待处理 | 时钟线框 | 表盘浅色填充 | 鼠标进入待处理页时，分针顺时针扫过一圈，`duration-slow`。离开时立即复位，不倒转。键盘切页时分针保持静止 |
| 日历 | 装订日历线框 | 日历浅色填充，页内出现对勾 | 以描边动画画出对勾 |
| 客户档案 | 通讯录线框 | 书页浅色填充 | 仅改变填充和颜色 |
| 已移除 | 带还原箭头的存档盒 | 盒身浅色填充 | 仅改变填充和颜色 |
| 文件库 | 文档与笔线框 | 文档浅色填充，笔移到书写位置并写出一行 | 笔平移 1.5px，新行以描边动画写出 |

- 未选中图标使用 `ink-muted`，悬停使用 `ink-secondary`，选中使用 `primary`，颜色过渡 `duration-fast-2`。
- 选中时填充层不透明度 0.18，进入 `duration-fast-2`，离开 `duration-moderate-1`。
- 打开动作使用 `duration-moderate-2` 与 `ease-enter`，关闭使用 `duration-moderate-1` 与 `ease-standard`，因此切换页面时新入口打开，旧入口同时更快收起。
- 减少动态效果时只保留颜色与填充淡入淡出，形态直接切换。

### 浮层（P0，已实现）

- 更多菜单与工作区菜单：缩放原点为触发按钮所在一角；淡入、上移 `shift-sm`、从 `scale-pop` 放大，`duration-moderate-1`，`ease-enter`；离开只淡出，约 100ms。键盘移动选中项无动画。
- 弹窗（六类表单、确认、News、许可证、设置）：遮罩淡入 `duration-moderate-2`、淡出 `duration-moderate-1`；卡片上移 `shift-md`、从 `scale-pop` 放大并淡入，`duration-moderate-2`，`ease-enter`；离开缩至 0.98 并淡出，约 140ms，`ease-exit`。News 遮罩只做图层淡入淡出，模糊强度不变。
- 事项抽屉：自右侧滑入，`duration-slow`，`ease-drawer`，遮罩同步淡入；收回约 200ms，使用 `ease-standard`（抽屉随时会被再次调出）。抽屉打开时切换事项只替换内容，不重新滑入。
- Toast：自底部上移 `shift-lg` 并淡入，240ms，`ease-enter`；离开下移 `shift-md` 并淡出，`duration-moderate-1`。错误提示不抖动。

### 反馈与数据

- 加载（P0，已实现）：加载超过 150ms 才显示加载圈，转速 0.8 秒一圈。本机数据不使用骨架屏。
- 保存中按钮（P0，已实现）：文字淡入淡出并显示 14px 加载圈。
- 进度条（P1，已实现）：宽度变化 `duration-data`，`ease-standard`，百分比数字同步滚动；首次渲染直接显示终值。
- 状态标签与计数角标（P1，已实现）：颜色过渡 `duration-moderate-1`；数字变化时新值自下方 `shift-sm` 淡入，`duration-moderate-1`。
- 提示横幅与弹窗内提示（P1，已实现）：高度展开并淡入，`duration-moderate-2`。
- 复制路径（P1，已实现）：复制图标切换为对勾 `duration-fast-2`，1.5 秒后恢复。
- 编辑中草稿（P2，已实现）：状态旁 6px 圆点 2 秒一次淡入淡出循环。减少动态效果时圆点保持静止。

### 页面与布局（P1，已实现）

- 页面切换（一级页面、进入项目详情、工具栏返回和前进）时立即显示新页面并淡入 200ms。页面从第一帧起可点击，列表不再重播进入动画。侧栏和顶栏保持静止。键盘触发的跳转直接切换。
- 侧栏在 `duration-slow` 内线性收展，顶栏开关的点击区域固定。图标同步左右平移，按下时保持原尺寸。减少或关闭动效时图标留在原位。再次点击可立即反向。底部标志随侧栏裁切，图形标始终可见。
- 状态标签栏下划线和分段控件选中块按当前按钮的左右边界裁切并平移，`duration-moderate-2`，`ease-standard`；键盘切换时指示条直接到位。下方列表只淡入 `duration-fast-2`。
- 列表：首次载入时前 10 行依次出现，每行间隔 16ms；页面切换不再重播这次进入。切换筛选只淡入，搜索输入不动画；新增行平滑滚动并以 `primary-soft` 高亮 1.2 秒；若滚动会把当前焦点按钮带出画面，则不滚动。删除或切换分组后，仍在列表中的行 FLIP 移动 240ms。
- 卡片悬停：阴影过渡至 `workspace-card-shadow-hover`，`duration-moderate-1`。行保持原位。空状态与错误状态图标自 0.96 放大并淡入。
- News 折叠项使用 `::details-content` 与 `interpolate-size` 展开，`duration-moderate-2`。

### 关键时刻（P2，已实现）

- 项目名随页面一起淡入淡出，不单独从列表飞到标题。
- 阻止关闭反馈：操作进行中尝试关闭抽屉或弹窗时，水平轻推 4px，`duration-moderate-1`。
- 资料进度达到 100% 时状态标签切换为已完成并以 300ms 描出对勾，不使用彩带。
- 设置中提供“界面动效：跟随系统 / 减少 / 关闭”，写入根元素 `data-motion` 并记在本机。测试模式强制关闭，优先于这项设置。

### 减少动态效果（已实现）

系统开启“减少动态效果”或根元素 `data-motion="reduce"` 时，移除位移、缩放和依次出现效果，只保留 120ms 以内的淡入淡出；页面加载圈和保存中按钮的加载圈都改为透明度呼吸，不再旋转。根元素 `data-motion="off"` 时所有过渡与动画立即完成，Electron 端到端测试默认使用该模式；录制实机动效时设置环境变量 `WORKPACK_TEST_MOTION=on`。设置页可以选择跟随系统、减少或关闭，选择记在本机。

## 产出显示名称

产出操作菜单提供「修改显示名称」，文件库和事项共用同一编辑弹窗。输入框预填当前名称，下方显示当前版本号及原始文件名，名称空白或未变化时禁用保存。名称可重复，产出通过 ID 区分。保存只更新产出显示名称和更新时间。版本文件名、文件内容、最终版及草稿保持原状。搜索同时匹配显示名称和原文件名。

## 已移除

左侧「已移除」列在文件库下方。页面按「今天」和「更早」分组，按移除时间从近到远列出原名称、类型和归属，可按项目、客户、事项、文件项、产出或文件名搜索。类型使用小标签，记录间用细线分隔。上级记录已移除时，恢复按钮原位显示需要先恢复的对象。

单份产出在事项当前版和文件库产出菜单中提供「移除产出」。确认时显示产出名、当前版本号及文件名。已移除列表保留项目、事项、日期、文件项、版本号与文件名，支持定位所属文件项。恢复时展示同一组信息。

已有产出的上级记录使用「移除」，确认时说明保留的文件、历史和恢复入口。恢复时核对名称和所属位置。没有产出的记录保留原有删除操作及影响范围提示。

受阻记录提供所属项目和事项的定位入口，按记录 ID 匹配。定位页独立显示目标记录，保留返回路径及筛选位置。恢复逐条确认，完成后返回来源记录。窄窗口允许操作区域换行。

## 草稿箱

单份已修改、文件存在且未锁定的草稿提供「保存到项目」。同一目标有多份草稿或目录内有另存件时，用户可定位事项选择稿件。保存沿用事项内的版本核对和草稿保护。成功后焦点移至相邻草稿或搜索框，失败后保留草稿与筛选。

侧栏「草稿箱」展示当前工作空间已有的编辑会话，按更新时间倒序排列。每张卡片显示稿件、项目、事项、文件项和状态。状态来自编辑会话的文件检查结果，缺失文件仍显示以便处理。项目下拉按项目 ID 筛选，可与名称及状态搜索组合。同名项目显示客户，客户也相同时显示项目编号后 8 位，尾号重复时显示完整编号。日历沿用相同规则。草稿搜索可用空格组合项目、事项、文件项、稿件名和状态，所有关键词都需匹配。切换工作空间或项目移除后清除失效选择。

保存草稿时，应用登记暂存目录和完整副本的文件指纹、内容摘要。启动时只清理项目标记、目录身份、文件指纹和摘要均匹配的暂存文件。目录为空时才移除。复制中断、文件被替换、路径异常或缺少登记时保留文件。

草稿箱和事项抽屉保留「继续编辑」和「保存到项目」文字。打开文件夹和刷新使用带悬停提示、键盘提示及读屏名称的图标按钮。草稿箱的「定位事项」放在更多操作里。快捷操作沿用事项内的会话流程。继续编辑仅在当前稿件存在且格式受支持时启用。刷新后显示状态反馈，操作结束后焦点返回原按钮。「定位事项」打开事项抽屉，滚动并聚焦对应草稿，关闭后焦点返回更多操作按钮。草稿箱随工作空间快照更新。窄窗口中操作区移至行下方并允许换行。

## Content & Copy

使用简体中文。页面标题直接命名对象，按钮直接描述动作。空状态使用一行文案和必要操作。保留用户备注、错误及数据迁移信息。

同一对象在页面标题、按钮、提示和无障碍名称中使用同一名称，避免用同义别称。表单使用「事项日期」和「资料截止日期」；日历空间不足时可将「资料截止日期」缩写为「资料截止」，含义保持明确。

## Do's and Don'ts

使用共享颜色、间距和组件规则。真实资料进度显示百分比和进度条。界面使用本机字体和真实数据，入口对应 WorkPack 的实际行为。

## Responsive Behavior

核对 1600×1000、1280×800 和 1050×700。窄窗口优先保留项目及文件列，次要文本可换行，右侧面板可滚动。抽屉限制在侧栏以外的窗口宽度。弹窗最大高度为视口减去 48px。

## Agent Prompt Guide

新增页面先按「一级布局」确定内容分区，再按「工具栏」选择筛选入口。参照 WorkPack 同类页面的控件、行高与反馈。调整视觉样式时保留原有点击范围、键盘操作、筛选状态和返回位置。以 Electron 实际运行截图核对。

## Iteration Guide

运行设计对比度检查、类型检查、单元测试和 Electron 端到端测试。涉及交互或尺寸时核对键盘、长名称和窄窗口。

## Known Gaps

参考截图中的优先级、头像和历史趋势属于 Linear 的数据。Windows 标题栏和字体由系统呈现。
