<div align="center">

<picture>
  <img src="assets/Dela_white_bg.png" alt="Uni" width="160">
</picture>

</div>

---

<div align="center">

**An Agent Harness designed for SJTUer**
</div>

<div align="center">

_The world keeps changing. Uni stays with you._

</div>

---

> [!IMPORTANT]
> 下载、安装或使用 Uni，即视为你已阅读并同意本项目的[使用条款](docs/terms.md)与[隐私条款](docs/privacy.md)。
> 如果你不同意其中部分内容，可以跳过对应服务的配置、不提供该项凭据，从而仅使用其余功能；如果你不同意全部条款，请停止使用并卸载本软件。
>
> Demo 演示与下载见 [Dela 官网](https://dela.changyo.me)。

Uni 是基于 [Chang-Yo/Dela](https://github.com/Chang-Yo/Dela) 定制的交大学习工作台。阅读、编辑和校园服务等功能吸收了 [Dela 3.4.1 及此前版本](https://github.com/Chang-Yo/Dela/blob/v3.4.1/CHANGELOG.md) 的部分更新。

Uni 的内核基于 Pi 构建，所有的校园服务功能都通过交大公开 API 和学校服务器交互。凭据经系统钥匙串加密后保存在本机。使用 AI 功能时，相应的提问和上下文会发送给配置的模型服务。

## 功能概览

**水源社区与课堂视频下载属于试验功能，可在 “设置 > 通用 > 试验功能” 中开关；除“今天”和“任务中心”外，侧栏功能入口可在 “设置 > 通用 > 导航入口” 中隐藏。**

### 校园信息服务

- **交大云盘**　选择「仅开启自动拉取」可创建空云端目录，启动时同步云端更新，也可每 30 分钟拉取一次。与 Dela 共用云盘的 `Dela/projects` 目录。上传需确认，双端冲突保留原件，不传播删除。

- **Canvas 课程资料快捷预览**：分别同步课程文件、公告、讨论和作业，支持打开课程页面中的附件和批量下载；「添加到项目」可将课件引用放入所选本地项目的根目录，支持批量导出课件
- **校园邮箱**：支持交大邮箱和任意第三方 IMAP/SMTP 邮箱的收信与写信功能，还可以本地保存草稿
- **课堂视频回看**：合并本学期课表与点播课程，支持续播、语音识别文稿跳转和录音稿导出，还支持将课堂视频全量缓存到本地
- **课表日历**：通过教学信息网获取个人课表，月视图支持“滑拽式”创建事件，支持和 TODO 双向互通
- **水源社区（beta）**：通过 Discourse User API Key 安全授权，为您提供水源的另一种阅读体验，并且可以接入 Agent 被调用
- **全局搜索**：按任务名或成果文件名跳转至任务中心，也可搜索项目、会话、邮件、课程资料、本地文件和设置
- **TODO**：支持 Canvas 课程作业完成状态提醒，支持写入课表日历；可以在月历图和列表两种视图中切换

### Agent 功能

Uni Harness 基于 Pi 构建，可以作为一款通用 agent 产品使用，并且 Uni 在 Coding 领域进行了特别加强。

Uni 支持导入第三方 skills 和接入 MCPs，通过**内置的校园 skills** 可以快速获取到用户的校园信息数据，比如读取 Canvas 课程状态，获取 Canvas 课程资料，读取个人所有邮件，获取课表，获取水源讯息、按时间范围读取课堂语音文稿与批量保存文稿等等，详情可以直接阅读应用内的内置校园 skills。

Uni 提供自定义的 `web_search` 工具接入（如 DeepSeek、Brave、Google，默认关闭，需自备 API KEY），还提供免费的 `web_fetch` 工具（默认开启）。

Uni 还兼容大部分 Pi Packages 生态。可以安装 Pi 社区的 package（扩展、skills、提示模板），来源支持 npm、git 与本地目录；扩展与 Uni 同权限运行，安装前请确认来源可信。

Uni 的 **remote project** 可以把远端服务器目录登记为项目：通过 SSH 建立连接后，Uni 上传 helper runtime 维持本机与服务器之间的稳定通道，Agent 的读写与命令直接在服务器上执行，远端目录变化实时同步到文件树。远端文件可在应用内预览与下载。

在「项目」里选择远程项目，直接启动任务，在「任务中心」查看进度与远端成果。每轮对话前重新读取远端项目说明和技能目录。独立工作可由子 Agent 在同一项目内并行处理，结果回到主会话。在「设置 → 内置能力」调整并发上限或关闭协作。

**MinerU 文档解析**默认关闭。在「设置 → 内置能力」中可选免登录轻量版（最多 10 MB、20 页）或配置个人 Token 使用精准版。点击「测试解析」可以用内置示例核对联网结果。「学习 → 问这门课」还可选一份 PDF 补充可检索正文。解析需要向 MinerU 发送整份文件，确认后才上传，普通检索不会触发上传。

### 工作台功能

- **今天**：按三天内截止或已逾期筛选优先事项，逐日查看未来一周的日程，直接打开作业、进行中的任务与最近成果
- **任务中心**：作业、笔记和项目操作进入持久队列，就地查看进度与成果；关闭窗口仍可后台处理，明确退出后保存进度，重启由用户恢复
- **生活与项目**：共用待办与日历，记录重复事项的每次完成、习惯和实际睡眠；项目保留原目录，管理目标、里程碑与交付物，Git 同步先检查所选范围
- **数据与约定**：按个人、课程和项目保存可编辑的约定；备份显示外部目录覆盖并校验文件，恢复到新位置后再选择启用，保留原数据
- **课程学习中心**：从未提交作业直接打开本地答案，通过「问这门课」检索课件并跳回原文。按文件、页段或章节整理笔记与练习，解析可直接展开，作答与自评可选
- **课程知识库**：按所选课件分组生成讲义、核对原文引用并保存断点；正文检索可单独使用。图文补读将缺正文或含图形的页面交给视觉模型，并分开保存原文与转写。分组校验与断点设计参考 [SJTU Learning Assistant](https://github.com/Augety-silence/sjtu-learning-assistant)。
- **阅读与随记**：PDF 支持目录、四色高亮、评注和选段解释。标注保存在本机，不改动原文。PDF 摘录与聊天回复均可另存为 Markdown 笔记
- **Markdown 笔记编辑**：预览支持章节目录、跨文档跳转、GitHub 提示块和 YAML 属性表，导出 PDF 保留数学公式、表格、本地图片与 mermaid 流程图
- **文件编辑**：任意文本文件都能打开编辑（包括 `.env`、`Makefile`、无后缀日志），按内容而不是扩展名识别；1 MB 以上只读预览
- **内置终端**：用户可以直接在应用打开内置终端（Git Bash），如果是 remote project 则默认为 ssh，默认继承项目目录作为启动路径

## 技术栈

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.1-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## 下载安装

原版 Dela 的安装包在 [Dela 官网](https://dela.changyo.me) 和[上游 GitHub Releases](https://github.com/Chang-Yo/Dela/releases/latest) 提供。可按下方步骤从当前仓库构建 Uni。

## 本地开发

推荐使用 [`.node-version`](.node-version) 指定的 Node.js 与 [`package.json`](package.json) 的 `packageManager` 指定的 pnpm，兼容范围见 `engines`（本机可用 `. ./scripts/use-local-tools.ps1` 启用仓库内固定版本）：

```sh
pnpm install
pnpm dev
```

| 命令                | 用途                                                  |
| ------------------- | ----------------------------------------------------- |
| `pnpm dev`          | 启动开发服务器和窗口，监听主进程/preload 变更         |
| `pnpm build`        | 类型检查与 main/preload/renderer 三入口生产构建       |
| `pnpm test`         | Vitest 单元测试                                       |
| `pnpm smoke`        | Electron 内 SQLite、React 渲染与 preload 隔离冒烟检查 |
| `pnpm package:dist` | 生成 Windows 安装包                                   |

环境搭建细节、冒烟测试与代码组织约定见 [开发文档](docs/DEVELOPMENT.md)；版本与发布流程同样在其中。

## 文档

| 文档                               | 内容                               | 读者           |
| ---------------------------------- | ---------------------------------- | -------------- |
| [开发文档](docs/DEVELOPMENT.md)    | 架构、各子系统约定、构建与发布流程 | 贡献者（先读） |
| [使用条款](docs/terms.md)          | 软件性质、责任划分与免责范围       | 使用者         |
| [隐私条款](docs/privacy.md)        | 数据存放位置与联网去向             | 使用者         |
| [更新日志](CHANGELOG.md)           | 按版本分节的变更记录               | 贡献者         |
| [贡献指南](CONTRIBUTING.md)        | 环境准备、提交规范与协作方式       | 贡献者         |
| [功能边界](docs/what-we-not-do.md) | 明确不做与需先讨论的功能           | 贡献者         |
| [安全策略](SECURITY.md)            | 漏洞报告渠道、支持范围与安全边界   | 使用者、贡献者 |
| [校园接口资料](docs/sjtu-apis.md)  | Canvas 实测数据结构与交大接口索引  | 贡献者         |

## 贡献者

![Contributors](https://contrib.rocks/image?repo=Chang-Yo/Dela 'Contributors')

## 许可

本项目以 GNU General Public License v3.0（GPL-3.0-or-later）发布，全文见 [LICENSE](LICENSE)。代码与素材版权归原作者所有。

## 赞助鸣谢

您可以前往 “设置 > 关于” 页面为作者提供赞助 🙏

<table>
  <tr>
    <td width="80" align="center" valign="middle">
      <img src="assets/sponsors/FRAMENEO_logo_black.png" width="44" alt="FRAMENEO logo">
    </td>
    <td valign="middle">
      <a href="https://www.frameneo.com/"><strong>FRAMENEO</strong></a><br>
      为 Dela 的软件包分发提供免费的高速 CDN 服务。
    </td>
    <td valign="middle">
      <a href="https://www.frameneo.com/">FRAMENEO Website</a>
    </td>
  </tr>
</table>
