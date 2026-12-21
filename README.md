# JFox

JFox 是一款支持多数据源插件、统一界面语言与双语字幕的桌面与 Web 媒体播放器。

A desktop and web media player with multi-source plugins, unified interface localization, and bilingual subtitles.

## Features / 主要功能

- **Multi-source plugin architecture / 多数据源插件架构**：通过独立的源仓库管理与 QuickJS 沙盒运行多来源插件，统一首页、搜索、筛选、演员目录与播放线路切换。
- **Unified interface language / 统一语言显示**：支持简体中文 (`zh-CN`)、English (`en`) 与 Español (`es`)，标题与分类内容按所选界面语言显示。
- **Bilingual subtitles & local playback / 双语字幕与本地播放**：支持本地视频与 `.srt`/`.vtt` 双语字幕对齐、对白时间轴与离线播放。
- **Desktop shell / 桌面端外壳**：基于 Electron 的 macOS 桌面应用，内置本地后端进程与启动自检。

## Source Repository / 数据源索引

在应用内 **来源 (Sources)** → **添加来源 (Add source)** 中填入：

```text
https://raw.githubusercontent.com/arniar-mk/jfox-sources/main/dist/index.json
```

对应插件仓库：[arniar-mk/jfox-sources](https://github.com/arniar-mk/jfox-sources)。

## Quick Start / 快速开始

需要 Node.js `>= 22` 与 `pnpm`。

```bash
pnpm install
pnpm dev         # 启动前端开发服务器 (UI mock 模式)
pnpm dev:live    # 启动连接本地桌面后端的联调模式
```

常用检查与构建命令：

```bash
pnpm typecheck   # TypeScript 类型检查
pnpm lint        # ESLint 检查
pnpm test        # 运行单元测试 (Vitest)
pnpm build       # 构建生产产物
```

桌面端说明与打包脚本位于 `desktop/` 目录（见 `desktop/README.md`）。

## License / 许可证

本项目遵循 `AGPL-3.0-only` 许可证。完整许可证文本与第三方声明见 [desktop/LICENSE](desktop/LICENSE) 与 [desktop/NOTICE](desktop/NOTICE)。
