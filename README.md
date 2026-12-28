<p align="center">
  <img src="docs/assets/social-preview.png" alt="WorkPack 工作台预览，展示今日安排和项目进度" width="720">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workpack-logo-on-light.png">
    <img alt="WorkPack" src="src/renderer/src/assets/workpack-logo.png" width="260">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Vyenkor/WorkPack/actions/workflows/ci.yml"><img src="https://github.com/Vyenkor/WorkPack/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 状态" title="CI"></a>
  <a href="https://github.com/Vyenkor/WorkPack/releases/latest"><img src="https://img.shields.io/github/v/release/Vyenkor/WorkPack?sort=semver" alt="最新版本" title="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="许可证：PolyForm Noncommercial 1.0.0" title="许可证"></a>
</p>

<p align="center">
  <a href="https://github.com/Vyenkor/WorkPack/releases/latest">下载 Windows x64 稳定版</a> ·
  <a href="https://github.com/Vyenkor/WorkPack/releases">更新日志</a> ·
  <a href="docs/USAGE.md">使用指南</a> ·
  <a href="docs/DEVELOPMENT.md">开发指南</a>
</p>

**在 Windows 上管理项目资料、文件待办和文档版本。**

一份设备交付清单，从起草到客户签字，往往要改好几次。WorkPack 把模板、草稿、每次保存的版本和待办放在同一个事项里。打开「待处理」，就能看到哪份资料还要复核、哪份在等签字。

## 在日历里安排交付

**月视图**把项目计划、事项日期和资料截止日放在同一张日历上。选中交付当天，右侧就会列出经办人、要交的文件和每份文件的待办。日期还没定的事项可以先放在「未排期」，确定后再补上日期。

![月视图选中设备交付当天，右侧列出交付清单、合同确认单和归档清单](docs/assets/calendar.png)

**周视图**按天列出这一周的安排。勾选「只看未完成」，就能找出还要跟进的事项。收到签字件后，直接在右侧勾选「签字确认」。事项日期和资料截止日列在事项下方。交付时间有变，点「改期」选择要调整的日期。

![周视图按天列出培训、点检和交付安排，右侧可逐项勾选文件待办](docs/assets/calendar-week.png)

## 跟进项目进度

从**工作台**打开当天的安排，或点进度圆环进入项目。每个项目都有独立的文件夹，项目下按「设备出库与交付」「现场验收资料」等事项整理文件。

![工作台显示今天的设备交付安排、四个项目的资料进度、最近动态和待办概览](docs/assets/workbench.png)

<details>
<summary>查看项目卡片和待处理清单</summary>

**项目**默认显示卡片。点右上角的「列表」可按列对照各项目的进度。切换视图时，搜索词、客户和负责人等筛选条件会保留。结束的项目可移到「已归档」，随时查阅或恢复。

![项目卡片显示项目名称、客户、负责人和待办进度](docs/assets/projects.png)

**客户档案**按客户汇总项目、资料和历史记录。点开文件可直接回到对应事项。

在**待处理**中，圆环显示每份文件的待办进度。默认显示全部文件，点「待办状态」可筛选未完成或已完成的文件。点「文件」可按名称排序。按项目分组后，可在「更多筛选」中选择具体项目。按资料截止日分组后，点日期可在日历中查看当天的安排。

![待处理按项目列出文件、所属事项、待办状态和经办人](docs/assets/pending.png)

</details>

## 从原稿到签字件

1. **建立清单。** 新建事项时只需填写名称。点击「添加文件项」，把客户原稿拖到文件项上，从附件菜单选择「编辑副本」。常用文件可先存入[文件库的「模板文件」页签](docs/assets/library.png)，再选择「用模板编辑」。
2. **安排待办。** 每个文件项都有「准备文件」待办。按需要添加资料复核、签字确认和归档，完成一项就勾一项。
3. **保存草稿。** 用本机的 Word、WPS 或 ONLYOFFICE 编辑，按 `Ctrl+S` 保存并关闭文档，再点「保存到项目」生成新版本。
4. **收回签字件。** 把扫描件拖到「产出文件」区域。选「作为新版本 · 设备交付清单」，就能把签字 PDF 接在 Word 原稿之后。独立的回执可选「新增产出文件」。

![事项清单中的设备交付清单草稿已修改，可以保存到项目或继续编辑](docs/assets/project-drawer.png)

<details>
<summary>有几份草稿改到一半，怎么接着做？</summary>

打开**文件库 → 草稿箱**，按项目、事项、文件名或状态查找。点击侧栏「文件库」旁的数字可直达。已修改的单份草稿可以直接保存到项目。同一目标有多份草稿时，点「定位事项」核对要保存的文件。

![草稿箱列出两个项目的设备交付清单和各自的编辑状态](docs/assets/draft-inbox.png)

</details>

## 交付时选对版本

客户签回了第二版交付清单，同事又在第三版补了备注。把第二版设为**最终版**，你就能继续修改第三版，交付时仍能直接导出客户签过字的那份。

每一版都能单独记录说明和操作人。打开**文件库 → 产出文件**，点「当前版本」表头可以筛出还没指定最终版的文件。展开「版本历史」，可以核对原文件名、保存时间和版本说明。

![设备交付清单当前为 V3，V2 仍标为最终版](docs/assets/output-library.png)

| 要做的事 | 操作 | 结果 |
| --- | --- | --- |
| 单独取出第一版 | 在 V1 旁点「导出此版本」 | 另存一份副本，当前版仍是 V3 |
| 交付客户签字稿 | 将 V2 设为最终版，点「导出最终版」 | 取出签字稿 V2 |
| 从第一版继续改 | 在 V1 菜单里选择编辑新版本 | 修改后保存为 V4 |
| 直接采用第一版 | 在 V1 菜单里点「恢复为新版本」 | 用 V1 的内容生成 V4，前三版都保留 |

一次交付多份文件时，勾选产出，点**批量导出**，选择当前版或已指定的最终版。文件名会带上项目、事项和版本信息。缺少最终版的文件会单独列出，方便补齐。

[查看事项中的版本操作菜单](docs/assets/output-versions.png)

## 只记得客户和文件名的一部分？

按 `Ctrl+K` 输入 `云岚 清单`，就能找出云岚科技项目里的相关清单。多个关键词用空格分开，支持跨字段匹配，英文大小写和全角半角都能匹配。用方向键选中结果，按 Enter 定位到待办、附件或具体版本。

![全局搜索分别高亮云岚和清单，并显示匹配结果所属的项目与事项](docs/assets/global-search.png)

## 从 Linear 导入项目和事项

在**设置 → Linear** 中用只读密钥连接账号，预览项目和关联客户。可以新建本地项目，也能关联已有项目，再勾选要导入的事项。后续有变动时，逐项核对并选择更新哪些字段。变更只写入本机。

断网后仍可用 `WP-123` 这样的编号查找已导入的事项。[查看连接与导入步骤](docs/USAGE.md#连接-linear可选)

![Linear 项目预览展示负责人、紧急程度、计划日期和关联客户，使用模拟数据](docs/assets/linear.png)

## 安装、备份与恢复

在[发布说明](https://github.com/Vyenkor/WorkPack/releases/latest)中查看稳定版功能，下载 Windows x64 安装包，运行 `WorkPack-<版本>-Setup.exe`。打开「我的工作空间」中的**设置 → 存储**，可以查看或更改项目、模板和工作空间的位置。

从 v0.7.2 起，Windows 版可以在应用内更新。使用旧版时，先手动安装一次支持更新的版本。以后看到工作空间旁的蓝点，打开 **News** 查看下载进度，保存好工作后点「重启并更新」。在**设置 → 软件更新**中可以调整下载和安装时间。

**数据保存在本机。** 当前文件在事项文件夹里，历史版本由项目内的 Git 版本库管理。Windows 安装包已包含 Git，离线也能保存和查看版本。

![存储设置中的创建备份与从备份恢复入口](docs/assets/backup.png)

- **换电脑或升级前**，点[创建备份](docs/USAGE.md#创建工作空间备份)，保存数据库、模板、已登记的项目文件、草稿和版本历史。备份未加密，请选可信位置，未登记的文件需另行保存。
- **需要还原时**，点[从备份恢复](docs/USAGE.md#从备份恢复工作空间)，选好位置后会创建独立副本，原工作空间和备份都会保留。
- **误移除记录时**，在[已移除](docs/assets/removed.png)中找回项目、事项、文件项或产出。恢复产出时也会恢复版本历史和最终版选择。

以上为 WorkPack 实际运行截图，使用临时项目和示例文档。Linear 预览使用模拟数据。截图完成后已清理演示数据。

## 开发与验证

使用 Node.js 26 和 npm，依赖由 `package-lock.json` 锁定。已安装 nvm 的开发者可以在仓库根目录运行 `nvm use`，按 `.nvmrc` 切换到与 CI 一致的主版本。

```bash
npm ci
npm run dev
```

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run dist
```

构建、数据目录、截图复现和版本发布见[开发指南](docs/DEVELOPMENT.md)。界面规范见 [DESIGN.md](DESIGN.md)，协作约定见 [AGENT.md](AGENT.md)。产品规划、一期实现记录和当前技术架构见[产品规划](Agent/Codex/产品规划/00_规划索引.md)。
