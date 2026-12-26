# WorkPack M0 Git 版本管理验证

日期为 2026-12-09。**状态：历史验证报告。** 验证基线为 `main` 的 `55b4a4f`，原型位于本地分支 `codex/m0-git-output-prototype`。当前正式实现和与原方案的差异见[第一阶段迭代开发方案](第一阶段迭代开发方案.md)；本文中的容量数据用于后续制定限额。

截至 2026-12-25，“独立的无 Git Windows 镜像实测”和产品大文件限额仍为待验收事项。

## 实现和验收范围

每个项目在 `.workpack/outputs-repo` 建立受管裸仓库。Git 适配层读取项目标记，用独立临时索引准备产出提交，再以旧引用为前置条件更新项目的 Git 引用。版本清单记录原始文件名、格式、SHA-256、项目 ID、产出 ID 和操作 ID。历史导出从指定提交读取，并在核对字节后排他发布文件。[Git 适配层](../../../../src/main/git-output-store.ts)

实验 SQLite 在发布前保存旧引用和待发布提交，发布后在同一事务写入版本、当前版和完成回执。重复请求读取同一回执。正式业务库结构和界面接入留给 M2。[恢复原型](../../../../experiments/m0-git/recovery.ts)

| 场景 | 验证结果 |
| --- | --- |
| NSIS 安装和运行 | 在 Windows x64 上安装到含中文和空格的路径，验证后卸载实验包。 |
| Git 共存 | 系统 Git `2.55.0.windows.3` 在测试 `PATH` 首位，内置 Git 实际调用版本为 `2.56.1.windows.2`，辅助程序也从安装包取用。已有项目仓库与测试用 Git 配置的文件哈希保持一致。 |
| 字节一致性 | 同一产出的 DOCX V1、PDF V2 能独立导出，SHA-256 与原件一致。同名导出保留原文件。 |
| 中断与重试 | 强制终止于引用发布前、发布后、数据库登记后。重启补齐记录或返回原回执，重试没有产生重复版本。同项目并发保存按顺序登记。 |
| 恢复失败处理 | 暂存缺失时提示重选，错误内容会被拒绝。已有版本的项目在原仓库缺失或 Git 引用偏离最后登记的提交时拒绝保存，恢复原仓库或引用后可重试。Git 对象缺失时保留恢复材料。内置 Git 缺失时提示修复安装。 |
| 正式包隔离 | 对正式应用实际打包并检查归档及资源目录，实验入口和 MinGit 仅出现在实验包中。 |

子进程环境移除系统 Git 的 `PATH` 后已跑通完整验证。本机系统 Git 仍然存在，独立的无 Git Windows 镜像尚待实测。这项验证是锁定 MinGit 为一期运行时的最后一项环境验收。

## 容量实测

环境为 Windows 10 x64（19045）、NTFS、Core i9-13900HX 和约 32 GiB 内存。用高熵合成 Word、Excel、PDF 及扫描 PDF 样本共跑 16 次保存和导出，结果均通过 SHA-256 校验。耗时为应用内计时，内存为 Electron 和 Git 子进程工作集的采样峰值。

| 样本大小 | 保存 | 导出 | 保存时合计内存峰值 | 仓库单版增量 |
| --- | --- | --- | --- | --- |
| 约 25 MiB | 1.82–2.44 秒 | 0.34–0.54 秒 | 242.0–264.4 MiB | 约 25.0 MiB |
| 约 100 MiB | 4.56–5.37 秒 | 0.64–0.76 秒 | 350.4–355.8 MiB | 约 100.0 MiB |
| 约 250 MiB | 9.24–12.35 秒 | 0.79–1.62 秒 | 479.1–494.4 MiB | 约 250.1 MiB |

250 MiB 扫描 PDF 连续保存 5 版后，裸仓库占用约 **1.22 GiB**。单次保存的暂存峰值约 **250 MiB**，导出暂存峰值约 **250 MiB**。实验安装包为 **138.88 MiB**，相比同一原型的无 Git 对照包增加 **39.04 MiB**。

M2 可用每份文件约一倍的大小分别预估暂存和仓库增量。同卷保存时，两项合计约为文件大小的两倍，入盘前还需留出余量。大文件保存需要显示进度，首版产品限额、容量提醒和超时在低配置电脑及真实业务样本上复核后确定。250 MiB 为本轮压测上限。

## 复跑

在 Windows x64 和 NTFS 上运行。仓库依赖通过 `npm ci` 安装，验证脚本使用 Python 3.9 或更高版本。

```powershell
npm.cmd run dist:m0-git
npm.cmd run test:m0-git
```

`npm.cmd run test:m0-git -- --quick` 运行功能用例和小样本。干净 Windows 上可以直接使用已生成的实验包和 `build.json`。复制 `scripts` 下的 `m0-git-verify.py`、`m0_git_fixtures.py`、`m0_git_measure.py`。以下命令在验证前检查机器原始 `PATH`。

```powershell
python m0-git-verify.py --delivery .\M0_Git --scratch .\m0-test --require-no-system-git
```

构建和验证结果写入 `Agent/Codex/artifacts/M0_Git`。`build.json` 记录 MinGit 来源、安装包哈希和对照包尺寸，`verification.json` 保存每个样本的耗时、内存、暂存及仓库大小。构建脚本按官方 ZIP 的 SHA-256 校验 MinGit，并随包保留许可证。[构建脚本](../../../../scripts/m0-git-build.cjs) · [验证脚本](../../../../scripts/m0-git-verify.py) · [MinGit 发布记录](https://github.com/git-for-windows/git/releases/tag/v2.56.1.windows.2)
