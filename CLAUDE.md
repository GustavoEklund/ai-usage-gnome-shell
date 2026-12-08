# CLAUDE.md

GNOME Shell extension showing Claude Code usage in the top bar. Ubuntu 24.04 /
GNOME 46 is the reference target.

## Commands

```bash
make setup        # npm install + activate .githooks (run once after cloning)
make release VERSION=x.y.z  # promote [Unreleased], bump, verify, commit, tag
make lint         # eslint, GJS style guide, --max-warnings=0
make test         # vitest, unit tests only
make coverage     # vitest + the 100% threshold
make integration  # runs the real helper under gjs against a fixture HOME
make verify       # what pre-push and CI run: lint + coverage + integration + schema + metadata
make install      # copy to ~/.local/share/gnome-shell/extensions/ and compile schemas
make smoke        # enable/disable 10x, check the shell logged nothing new
```

Releasing is `make release VERSION=x.y.z` then
`git push origin main --follow-tags`; CI builds the zip and publishes the GitHub
release from the tag. See CONTRIBUTING.md for what counts as major, minor or
patch here.

Reload the shell after `make install`: X11 <kbd>Alt+F2</kbd> → `r`; Wayland needs a
re-login, and GNOME 50 has no X11 session at all. Watch it with
`journalctl -f -o cat /usr/bin/gnome-shell`.

## Architecture

Two processes, one JSON contract.

```
extension.js (inside gnome-shell)  ──spawns──▶  helper/main.js (gjs -m)
      ▲                                               │
      └──────────── snapshot JSON on stdout ──────────┘
```

**Nothing heavy runs inside gnome-shell.** No HTTP, no JSON parsing of the ~100 MB
of transcripts, no credential handling. The shell side is a view layer: it spawns
the helper asynchronously, normalizes what comes back, and draws it. Blocking the
shell's main loop freezes the entire desktop, so this split is not negotiable.

`src/lib/snapshot.js` defines the contract and is the trust boundary: whatever
arrives on the pipe goes through `normalizeSnapshot()` before anything touches it.

## Rules that are not style preferences

1. **Never write to `~/.claude/`.** The extension reads Claude Code's OAuth token
   and never refreshes it. Anthropic rotates the refresh token on use, so
   refreshing on a timer races Claude Code and the loser gets `invalid_grant` —
   signing the user out of their editor because a status icon wanted a fresher
   number. The cost is that an expired token freezes the percentages, and that is
   reported explicitly as `StatusCode.TOKEN_EXPIRED` rather than hidden.

2. **Never log or serialize a token.** Every error string goes through
   `redactError()` from `src/lib/redact.js` before it reaches a log, a status
   `reason`, or the cache. There are tests asserting this; do not weaken them.

3. **The helper emits codes, the shell emits prose.** The helper has no gettext
   domain. It returns `{code, since, params}`; `src/lib/status.js` turns that into
   sentences. Never put a user-facing English string in `src/helper/`.

4. **Logic is pure, GI access is an injected adapter.** `ledger.js` receives a
   `readChunk`, `limits.js` receives an `http`. This is why the coverage gate is
   achievable — and why it must stay that way when adding code.

5. **Every limit is rendered generically.** The UI iterates `account.limits`; it
   never looks for "the session one". A limit Anthropic turns on server-side must
   appear with no code change. Read only the `limits[]` array from the API, never
   the legacy `five_hour` / `seven_day` top-level keys.

## Changelog: update it in the same commit

**Every user-visible change adds a line to `## [Unreleased]` in `CHANGELOG.md`,
in the commit that makes the change.** Not afterwards, not at release time —
`make release` refuses to run on an empty `[Unreleased]`, and a change that
reaches a release without an entry is invisible to everyone deciding whether to
upgrade.

The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Use the
existing headings: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`,
`Security`. Add the heading under `[Unreleased]` if it is not there yet.

Write for someone choosing whether to upgrade, not for someone reading the diff:

> **Fixed** — A rate limit was reported as a generic network error, so the
> indicator kept retrying instead of backing off.

not "fix status handling".

Skip the entry only for work with no user-visible effect: a refactor, a test, a
CI change, a comment. When in doubt, add it — a line nobody needed costs less
than a change nobody heard about.

Never edit a released section. Corrections go in the next one.

`tests/validate-version.js` enforces that `package.json`, `src/metadata.json`
(`version-name`) and the newest changelog heading agree; it runs in `make verify`.

## Testing and the gates

- `tests/unit/**` runs under **Node/vitest**, at **100% of lines, branches,
  functions and statements, per file**. The threshold is real: a new module with
  no test fails `make verify` and blocks the push.
- Files that import `gi://` or `resource:///org/gnome/shell/` cannot load in Node
  and are listed in `vitest.config.js` `coverage.exclude`, each with a reason.
  **That list is closed.** If new code needs to go on it, the logic is in the
  wrong file — extract it to a pure module beside it.
- `tests/integration/` runs the real helper under **gjs**, which is where
  GJS-versus-Node differences surface. Keep it.
- Hooks live in `.githooks/` (activated by `make setup`, no husky). `pre-commit`
  is lint + unit; `pre-push` is `make verify`. CI runs the same `make verify` —
  that is the gate that `--no-verify` cannot skip.

## GNOME specifics worth not rediscovering

- **`disable()` must undo everything `enable()` did**: destroy the indicator,
  `GLib.Source.remove()` every stored timeout id, disconnect signals, cancel the
  `Gio.Cancellable` and any `FileMonitor`, unload stylesheets, null the fields.
  This is the single most common reason extensions are rejected upstream.
- Nothing in the constructor, nothing at module import time.
- Code inside the shell logs through `createLogger(this)` from `src/lib/logger.js`,
  never through `console` directly (`log()` and `logError()` are lint errors). It
  uses `getLogger()` where the shell has it (48+) and builds the same
  `[AI Usage]` prefix where it does not (46, 47), so the journal reads the same on
  both. It redacts every message, takes a single value per call, and offers only
  debug, log, info, warn and error, the levels both paths have; `assert()`,
  `trace()` and `group()` exist on 48+ only and would throw on 46. **GLib drops
  `debug` and `info` unless `G_MESSAGES_DEBUG` is set** (measured on GJS 1.88), so
  use `log` for anything that has to be visible by default. The helper has no
  `Extension` and keeps `printerr`.
- **`structuredClone` does not exist in GJS 1.80** (GNOME 46). Verified, not
  assumed. Spread or build objects explicitly.
- **Progress bars must carry the `slider` style class**:
  `new BarLevel.BarLevel({style_class: 'ai-usage-bar slider'})`. Yaru declares
  `-barlevel-*` only under `.slider`, so a bare `BarLevel` renders colourless. With
  the class it inherits Ubuntu's accent automatically across all ten Yaru accent
  variants and both light and dark, plus the overdrive red for the danger zone via
  `overdrive-start`. Never hardcode a colour.
- **A shell version missing from `shell-version` fails silently.** GNOME Shell
  marks the extension `State: OUT OF DATE` and never loads it: still "enabled",
  no icon, nothing in the journal. That is how GNOME 50 / Ubuntu 26.04 broke it.
  When a new GNOME ships, read its page under
  <https://gjs.guide/extensions/upgrading/> (49 and 50 list no change to anything
  this extension uses), add the number, and check `gnome-extensions info <uuid>`.
- The `vertical` property of `St` widgets is deprecated since GNOME 48 and may be
  removed. Every vertical box here sets `orientation` when the shell has it and
  falls back to `vertical` only on 46/47; keep it that way.
- To test against another GNOME version without logging out, run a throwaway
  headless shell on a private bus: `dbus-run-session -- gnome-shell --headless
  --wayland --no-x11 --unsafe-mode --virtual-monitor 1280x720`, with `HOME`,
  `XDG_DATA_HOME` and `XDG_CONFIG_HOME` pointed at a temp dir and
  `GSETTINGS_BACKEND=keyfile`. Verified on GNOME 50.1. (GNOME 49 dropped the old
  nested mode; the guide's replacement is `--devkit`, which needs `mutter-devkit`.)
- No `session-modes` in `metadata.json`: the extension should disable itself on
  the lock screen, which stops polling for free.
- **Read a Soup response's code as `message.statusCode`, never `get_status()`.**
  The getter marshals into the `Soup.Status` enum, which has 54 members and is
  missing 429 (and 425, 426, 428, 431, 451). On a rate limit it throws
  `429 is not a valid value for enumeration Status`, which turned the one response
  that most needs handling into a generic network error with no backoff. There is
  an eslint rule for it.

## Facts already verified on the target machine

Do not re-derive these; they cost real time to establish.

- Limits come from `GET https://api.anthropic.com/api/oauth/usage` with headers
  `Authorization: Bearer <token>` **and** `anthropic-beta: oauth-2025-04-20`.
  There is no `claude usage` CLI command.
- Per-day and per-model tokens exist only in `~/.claude/projects/**/*.jsonl`;
  the API returns `seven_day_breakdown: null`.
- **Transcripts write each assistant message several times as it streams** —
  measured 2507 lines for 1240 real messages. Without dedup by
  `message.id|requestId` every total is inflated ~2x.
- **The repeats are not identical: `output_tokens` grows across them** (a real key
  reads `[1, 1, 282]`), so the *last* occurrence is the complete one. The ledger
  therefore stores one record per message and lets a later occurrence overwrite
  it — accumulating into day/model buckets would make the earlier, partial value
  uncorrectable. Keeping the first occurrence undercounts output by ~15%.
- Verify token totals against `npx ccusage@latest daily`, an independent
  implementation. On frozen days the numbers must match **exactly**; that
  cross-check is what caught the bug above.
- Transcript offsets are **byte** offsets. A transcript with any non-ASCII
  character makes character indices diverge from byte indices, so the newline scan
  runs on the `Uint8Array` before decoding.
- Account identity (`emailAddress`, `organizationName`) is in `~/.claude.json`
  under `oauthAccount` — a sibling of the config dir, not inside it.
- `Intl` compact notation, `RelativeTimeFormat` and `DateTimeFormat` produce
  byte-identical output in Node 22 and GJS 1.80, which is why unit tests in Node
  are trustworthy for formatting.

## Conventions

- 4-space indent, single quotes, semicolons, ES modules everywhere.
- SPDX header on every file; GPL-3.0-or-later.
- JSDoc on exported functions — the lint config requires complete tags once a
  block exists.
- Comments explain *why*, especially where the non-obvious choice was deliberate.
  Do not add comments restating what the next line does.
