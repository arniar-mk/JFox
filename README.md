# JFox

A desktop and web media player with multi-source plugins and bilingual subtitles.

## Features

- **Plugins for many sources.** Sources are plugins from repositories you add yourself. Each runs in a QuickJS sandbox, and all of them share one home page, one search with filters, one cast directory and one stream picker.
- **Bilingual subtitles.** Two `.srt` or `.vtt` files are matched line by line and shown together, with a timeline of the dialogue and a searchable list of lines.
- **Local playback.** Play a video file from your computer with your own subtitles, offline.
- **Phone access.** Scan a code on the same Wi-Fi, choose Allow on the computer, and use the same library on your phone. Saved titles and watch progress stay in step, and a phone can be removed at any time.
- **Your language.** The interface starts in English. Simplified Chinese and Spanish are in Settings, under Interface language.
- **Runs on your computer.** The macOS and Windows app is built on Electron, with its own local backend that checks itself at every start.

## Download

Get the installer from [Releases](https://github.com/arniar-mk/JFox/releases), where `SHA256SUMS.txt` lists the checksums. GitHub builds the installers from the source of each version. The macOS installer of 0.1.0 is an exception: it was built from that source on the developer's Mac.

| System | File |
| --- | --- |
| macOS 13 or later, Apple silicon | `JFox-<version>-arm64.dmg` |
| Windows 10 or later, 64-bit | `JFox-<version>-x64-setup.exe` |

The installers are not code-signed, so the system asks once before the first start:

- **macOS:** open JFox once and choose Done when it is blocked. Then go to System Settings → Privacy & Security and choose Open Anyway.
- **Windows:** when "Windows protected your PC" appears, choose More info → Run anyway. When you turn on phone access, the firewall asks whether JFox may use the network: allow private networks.

JFox says in Settings when there is a newer version and opens its download page. Install it over the old one; your library stays.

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

GitHub runs every check and builds both installers on each push. A version tag publishes the installers of a commit whose checks have passed:

```bash
node scripts/version.mjs 0.2.0    # sets the version everywhere; commit it
git push origin main              # wait until the checks have passed
git tag -a v0.2.0                 # the text of the tag becomes the release notes
git push origin v0.2.0
```

## License

`AGPL-3.0-only`. See [LICENSE](desktop/LICENSE) and the third-party [NOTICE](desktop/NOTICE).
