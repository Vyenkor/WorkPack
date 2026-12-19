# WorkPack

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workpack-logo-on-light.png">
  <img alt="WorkPack" src="src/renderer/src/assets/workpack-logo.png" width="260">
</picture>

**在 Windows 上管理项目资料、文件待办和文档版本。**

一份设备交付清单，从起草到客户签字，往往要改好几次。WorkPack 把模板、草稿、每次保存的版本和待办放在同一个事项里。打开「待处理」，就能看到哪份资料还要复核、哪份在等签字。

[下载 Windows x64 版](https://github.com/Vyenkor/WorkPack/releases/latest) · [更新日志](https://github.com/Vyenkor/WorkPack/releases) · [使用指南](docs/USAGE.md) · [开发指南](docs/DEVELOPMENT.md)

![工作台展示项目进度、最近动态和待办概览](docs/assets/workbench.png)

## 从客户原稿或模板开始

在项目里新建事项，只需填写事项名称。收到客户原稿后，点击**添加文件项**，填上文件名称，再把原稿拖到文件项标题上。从附件的更多菜单中选择**编辑副本**，就能保留原稿，另存一份修改稿。

有常用模板时，可以先在**文件库**导入，创建或编辑事项时勾选，再点**用模板编辑**。每份文件都有自己的「准备文件」待办，还可以加上复核、签字、归档等步骤。

用本机的 Word、WPS 或 ONLYOFFICE 修改草稿。按 `Ctrl+S` 保存并关闭文档，再点**保存到项目**，生成第一版产出。下次修改时，选**编辑新版本**。

![设备交付清单的草稿已修改，右侧可保存到项目、继续编辑或打开草稿文件夹](docs/assets/project-drawer.png)

## 客户要第一版，手头已经改到第三版

在事项的「产出文件」里找到 Version 1。点**只读打开**核对内容，再点旁边的 **···** 选择下一步。

| 你想做什么 | 选择 | 结果 |
| --- | --- | --- |
| 把第一版发给客户 | 导出此版本 | 另存一份带版本号的副本，项目里仍是第三版 |
| 交付时始终使用签字稿 | 设为最终版 | 上传修订稿后，仍可单独导出已指定的签字稿 |
| 从第一版接着改 | 基于 Version 1 编辑新版本 | 生成可编辑草稿，改完保存到项目后成为第四版 |
| 直接采用第一版 | 恢复为新版本 | 用第一版的内容生成第四版，前三版都保留 |

![设备交付清单共有三版，第一版的菜单提供编辑、导出和恢复操作](docs/assets/output-versions.png)

## 跨项目查找文档

顶部搜索支持项目、事项、文件项、附件和待办。按 `Ctrl+K` 输入关键词，用方向键选择带有项目上下文的结果，再按 Enter 定位。选择待办或附件时，事项清单直接滚动到对应位置。

![全局搜索中用所属项目区分同名事项](docs/assets/global-search.png)

点版本下的**待处理**，勾选已填写、已签字、已盖章或已归档。每一版单独记录，上传新稿后仍能查到旧稿确认过的阶段。

在**文件库 → 产出文件**按项目、客户、事项或当前阶段筛选，也可以搜索产出名和各版原文件名。即使签收单已从 Word 换成 PDF，输入旧文件名仍能找到对应产出。点**只读打开**查看当前版，展开**版本历史**核对各版阶段和最终版，也可直接导出指定版本。在 **···** 菜单中点**查看事项**回到文件清单。

![产出文件列表显示所属项目、客户、事项和当前版本](docs/assets/output-library.png)

## 跟进项目和待办

**项目**页展示每个项目的负责人、事项数量和资料进度。每个项目对应一个本地文件夹。

![项目列表中四个项目的客户、负责人和资料进度](docs/assets/projects.png)

**待处理**页默认列出未完成的文件。可以按项目或经办人分组，也可以切换到「已完成」查找办结记录。

![待处理页按项目分组展示文件、待办状态和经办人](docs/assets/pending.png)

**日历**可切换月视图和周视图，按日期显示项目计划、事项和资料截止时间。选中一天就能查看待办或新建当天的事项，还能打开「未排期」给事项补上日期。

![月历选中一天，右侧列出事项、文件和待办](docs/assets/calendar.png)

[查看周视图，按天对照所属项目、经办人和待办文件](docs/assets/calendar-week.png)

**草稿箱**把各项目正在编辑的文档放到一起。可按项目、事项、文件名或状态查找，点「定位事项」直接打开对应草稿所在的清单。

![草稿箱中按项目区分两份同名文档](docs/assets/draft-inbox.png)

**已移除**保留移出清单的项目、事项和文件项。已有产出的记录可以在这里恢复，找回原来的待办、附件和版本历史。

**文件库 → 模板文件**集中维护合同、交付清单和验收记录等常用原件。可按分类筛选，也能查看原件是否可用。

![模板文件列表展示分类、原件名称和可用状态](docs/assets/library.png)

以上均为 WorkPack 实际运行截图，使用临时项目和示例文档。截图完成后已清理演示数据。

## 安装和备份

1. 从 [GitHub Releases](https://github.com/Vyenkor/WorkPack/releases/latest) 下载 `WorkPack-<版本>-Setup.exe`，按向导安装。
2. 打开「我的工作空间」中的**设置 → 存储**，可查看或更改项目、模板和工作空间的位置。

**数据保存在本机。** 最新文档保留在事项文件夹中，历史版本由项目内的 Git 版本库管理。Windows 安装包已包含 Git，离线也能保存和查看版本。

备份前退出 WorkPack，同时复制工作空间数据、模板目录和完整的项目文件夹。请保留项目里的 `.workpack` 目录和 `.workpack-project.json` 标记文件。单独复制一份文档只能带走这一版。详见[使用指南](docs/USAGE.md)。

## 开发与验证

使用 Node.js 26 和 npm，依赖由 `package-lock.json` 锁定。

```bash
npm ci
npm run dev
```

```bash
npm run typecheck
npm test
npm run test:e2e
npm run dist
```

构建、数据目录、截图复现和版本发布见[开发指南](docs/DEVELOPMENT.md)。界面规范见 [DESIGN.md](DESIGN.md)，协作约定见 [AGENT.md](AGENT.md)。产品范围及后续开发安排见[产品规划](Agent/Codex/产品规划/00_规划索引.md)。
