# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.12.0] - 2026-12-09

### Added
- `--repos-private`: also show private repositories and folders that are not on GitHub in the repositories chart. Also asked by `setup` and remembered by the automatic refresh.

### Changed
- The repositories chart (`--repos`) now only shows repositories that are public on GitHub, unless `--repos-private` is given: a card that showed private repositories or plain folders drops them at its next refresh. Visibility is read from each repository's GitHub remote and checked with the GitHub API when the card is rendered; a repository that cannot be checked is left out.
- A local run prints the top 8 repositories and says which ones are not in the chart.
- The parse cache is rebuilt once after the update (about 15 s), to learn each repository's GitHub remote.

## [0.11.1] - 2026-12-09

### Fixed
- On macOS, a session run from a temp folder could be named in the repositories chart: the temp folder is now recognized under both of its paths (`/var/…` and `/private/var/…`).

## [0.11.0] - 2026-12-09

### Added
- `--repos`: optional chart of the 5 repositories most tokens were spent in, with the tokens processed in each and their share of the total (off by default, since it shows repository names on your public profile). `--repos-exclude <list>` leaves some out. Also asked by `setup`, remembered by the automatic refresh, added up across computers with `--sync-dir`, and printed by a local run.
- Nine new spend tiers, 14 in all: Iron, Bronze, Silver, Gold, Platinum, Emerald, Sapphire, Ruby, Amethyst, Diamond, Obsidian, Legendary, Mythic and Cosmic. A local run prints the tier next to the cost.

### Fixed
- The spend banner now prices Claude Haiku 5.5 (its responses were left out as an unknown model), with its higher prices for requests whose prompt is over 100,000 tokens.
- Claude Fable 5.2 and Claude Mythos 5.2 are priced at their own rates ($8 / $40 per million tokens, cache reads $0.20) instead of Claude Fable 5's, and Claude Sonnet 5.5 cache reads at $0.10 instead of $0.20. The amount shown goes down for a history that used them.

### Changed
- The tier thresholds are spread over the new ladder, so a card can change tier at the same amount: Bronze now starts at $25, Gold at $250, Diamond at $7,500 and Legendary at $20,000 (see the README for the full table).
- The parse cache is rebuilt once after the update (about 15 s), to learn which repository each response was written in. Snapshots written by an older version still add up; their tokens are just not shown per repository until that computer updates.

## [0.10.1] - 2026-10-23

### Changed
- The spend banner's tier now follows the amount shown for the chosen window (`--cost-period`), not the average per 30 days.
- Every merge to `main` with entries under `[Unreleased]` in the changelog now publishes a release automatically: minor version if something was Added, patch otherwise.

## [0.10.0] - 2026-10-17

### Added
- `--sync-dir <path>` (or `CLAUDE_STATS_SYNC_DIR`) adds up the usage of several computers, fully offline: each one writes a snapshot into a folder you sync between them (OneDrive, Syncthing…) and the card is rendered from the sum. Also asked by `setup`, remembered by the automatic refresh, with `--machine <name>` to name a computer and a `sync` command to check the totals per computer.
- `hook install` / `hook uninstall`: Claude Code `Stop` and `SessionEnd` hooks save this computer's snapshot after every response (detached, never slows Claude down), so a computer switched off is never more than a few seconds behind. `sync --background` is the command they run.
- The last good snapshot of each other computer is kept locally (`~/.claude-stats-peers`) and used when the shared folder or a file is unreachable for a while.

### Changed
- Transcripts are parsed once and cached (`~/.claude-stats-cache.json.gz`): only files that changed are read again, so a re-run takes about a second instead of reading the whole history. The numbers are unchanged.

## [0.9.0] - 2026-10-11

### Added
- `--cost-period 30d|5m|1y`: the spend banner can cover the last 30 days, 5 months or 12 months (calendar months), also asked by `setup`.

### Changed
- The spend banner now says plainly that it is an estimate at API prices and not the amount paid ("worth of usage · last 30 days", "at API prices, not the amount paid").
- The banner tier uses the average per 30 days, so longer windows don't inflate it.

## [0.8.0] - 2026-10-11

### Changed
- Messages, tokens and peak hour are now counted like the Claude app's stats card, so both show the same numbers: every transcript line counts (tokens include subagents), and the peak hour is the hour most sessions start at. The spend banner stays de-duplicated.
- New `messages` tile, shown by default in place of `prompts` (still available with `--tiles`).
- The spend banner has five tiers by amount (Bronze, Silver, Gold, Diamond, Legendary) with an animated glint, sparkles and glow; it no longer follows `--accent`.

## [0.7.0] - 2026-09-29

### Added
- `--cost`: optional banner with the cost of the last 30 days at API prices (off by default), also asked by `setup`.
- The local summary printed after a render shows that cost.

## [0.6.1] - 2026-09-24

### Changed
- Renamed the project to **Claude Stats**: repository `claude-stats`, package and command `claude-stats`, release file `claude-stats.tgz`. The `claude-usage-chart` command and release file remain available so existing installs and scheduled refreshes keep working.
- The release workflow can also be run by hand from the Actions tab; it then tags the commit with the `package.json` version.

## [0.6.0] - 2026-09-24

### Added
- `--version` / `-v` flag.
- Readable summary after a local render instead of the raw stats object.
- Unit tests (`npm test`) and CI on Linux, macOS and Windows with Node 18, 20 and 22.
- Release workflow: pushing a `v*` tag publishes the release and its `claude-usage-chart.tgz`.
- Issue templates, changelog.

### Fixed
- Scheduled refresh on macOS/Linux broke when an option (such as `--title`) contained `%`, and could expand `$`, backticks or quotes in the shell.
- Scheduled refresh when first run through `npx` pointed at a package that isn't on npm; it now uses the latest GitHub release.
- Invalid `--theme`, `--lang`, `--range` or `--repo` values are now rejected instead of silently ignored.
- `--dir` values with spaces or special characters are now URL-encoded for the GitHub API.

### Changed
- README rewritten: requirements, option tables, troubleshooting, uninstall and contributing sections.

## [0.5.1] - 2026-09-22

### Added
- Claude logo in the card header.
- Customization: heatmap palettes, accent color, title, tiles, sections, heatmap length, transparent background.

## [0.5.0] - 2026-09-22

### Added
- Token breakdown, models and top tools sections; book-length comparison.
- Configurable refresh frequency; de-duplicated, honest stats.
- English and French cards, light/dark/auto themes, guided `setup`.

[Unreleased]: https://github.com/Clovis500c/claude-stats/compare/v0.12.0...HEAD
[0.12.0]: https://github.com/Clovis500c/claude-stats/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/Clovis500c/claude-stats/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/Clovis500c/claude-stats/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/Clovis500c/claude-stats/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/Clovis500c/claude-stats/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/Clovis500c/claude-stats/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Clovis500c/claude-stats/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Clovis500c/claude-stats/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/Clovis500c/claude-stats/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Clovis500c/claude-stats/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/Clovis500c/claude-stats/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Clovis500c/claude-stats/releases/tag/v0.5.0
