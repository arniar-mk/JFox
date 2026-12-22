# JFox

A desktop and web media player with multi-source plugins and bilingual subtitles.

## Features

- **Plugins for many sources.** Sources are plugins from repositories you add yourself. Each runs in a QuickJS sandbox, and all of them share one home page, one search with filters, one cast directory and one stream picker.
- **Bilingual subtitles.** Two `.srt` or `.vtt` files are matched line by line and shown together, with a timeline of the dialogue and a searchable list of lines.
- **Local playback.** Play a video file from your computer with your own subtitles, offline.
- **Three languages.** The interface comes in English, Simplified Chinese and Spanish.
- **Runs on your computer.** The macOS app is built on Electron, with its own local backend that checks itself at every start.

## Add sources

Open **Sources**, paste this address under **Add sources**, and choose **Check**:

```text
https://raw.githubusercontent.com/arniar-mk/jfox-sources/main/dist/index.json
```

The plugins live in [arniar-mk/jfox-sources](https://github.com/arniar-mk/jfox-sources).

## Development

You need Node.js 22 or later and pnpm.

```bash
pnpm install
pnpm dev         # the interface on its own, with demo data
pnpm dev:live    # the interface with the local desktop backend
```

Checks and builds:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

The desktop app and its build scripts are in [`desktop/`](desktop/README.md), the interface guide in [`docs/FRONTEND.md`](docs/FRONTEND.md).

## License

`AGPL-3.0-only`. See [LICENSE](desktop/LICENSE) and the third-party [NOTICE](desktop/NOTICE).
