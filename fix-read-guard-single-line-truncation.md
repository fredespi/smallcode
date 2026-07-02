# WIP: Fix read-guard byte cap for single-line files

**Stage:** 6-implementation
**Pipeline:** lightweight
**Branch:** fix/read-guard-single-line-truncation
**Last Updated:** 2026-07-02

**Token Usage:** in=0 out=0 cache_create=0 cache_read=0 calls=0

---

## Problem

SmallCode's Context-Aware Read Guard (`src/session/read_guard.js`) trims oversized
tool results by keeping only the first N lines (default 30). This completely fails
on files with very few lines where each line is enormous — e.g. minified JSON.
`lines.slice(0, heads)` on a 1-line array just returns that whole line untouched,
silently defeating the guard.

Reproduced live in a real project (`~/Developer/iptv-fix`): `streams.json` is
19.8MB on a single line. Reading it dumped the entire file into the conversation,
producing an 8.4M-token request that hard-failed with a provider 400 error and
broke the active session (had to `/clear` to recover, and it recurred on the next
`streams.json` read since the underlying bug was still unfixed).

## Solution

Add a hard byte cap (`cap`, same constant already used elsewhere in the file,
default 8000 chars) on the sliced `head` in the aggressive-trim branch, so output
is always bounded regardless of line count. When the byte cap kicks in on top of
the line cap, the injected directive message says so explicitly.

Lightweight pipeline — this is a scoped bug fix with an existing test file to
extend, not new behavior needing BDD scenario/design review gates.

## Implementation Steps

### Completed ✅
- ✅ Root-caused the bug via `read_guard.js` source read + live trace inspection
- ✅ Reproduced with a Node one-liner (4MB single-line input) before touching code
- ✅ Implemented the byte-cap fix in the `aggressive` branch
- ✅ Verified no regression: normal multi-line aggressive-trim case still shows clean first-30-lines output
- ✅ Ran existing `test/read_guard.test.js` — found it already had a single-line test case that never asserted on output size (how the bug shipped undetected) — strengthened it with a size assertion
- ✅ Added a new explicit regression test reproducing the exact `streams.json` scenario
- ✅ `read_guard.test.js`: 8/8 passing
- ✅ Full suite: 296/296 passing (excluding `test/shell_session.test.js`, which hangs indefinitely and is unrelated — confirmed via grep it has no reference to read_guard; pre-existing issue, not touched)
- ✅ Reverted an unrelated `package-lock.json` diff produced by local `npm install` (npm-version churn, not part of this fix)
- ✅ Forked `Doorman11991/smallcode` to `fredespi/smallcode`, added as `fork` remote
- ✅ Created branch `fix/read-guard-single-line-truncation`, staged the two changed files, drafted commit message

### In Progress ⏳
- ⏳ Commit is blocked: `commit.gpgsign=true` via 1Password SSH signing, which requires an interactive approval. User is currently remote and can't approve the prompt — explicitly chose to wait rather than skip signing.

### Todo 📋
- 📋 Commit (once user is back locally and can approve 1Password)
- 📋 Push branch to `fork` remote (not `origin` — user explicitly said stick with the fork, don't push upstream for now)
- 📋 Decide whether/when to open a PR against `Doorman11991/smallcode` (user has only confirmed the fork step so far, not the PR itself)

## Next Steps

Waiting on the user to be physically at a machine where 1Password can approve the
commit-signing prompt. Once that happens: commit → push to `fork` → ask whether to
open the PR upstream now or hold.

## Blockers / Open Questions

- **Blocker**: 1Password SSH-signing requires interactive approval; user is remote right now and explicitly deferred the commit rather than bypass signing. Not a code blocker — the fix itself is done, tested, and verified live (global `smallcode` on PATH already runs the patched code via `npm link` to this checkout, independent of git commit state).
- **Open question**: Whether to eventually push directly upstream or keep this fork-only long-term — user said "stick with the fork for now," implying this may be revisited later.

## Notes

- The false-positive "interactive input detection" bug found in the same debugging
  session (a plain `urllib`-based script got refused by `create_and_run` claiming
  it contained `input`/`readline`/`stdin` calls when it had none) is a **separate**,
  still-unfixed bug. Per the Side-Discovery Protocol, it should get its own branch/
  WIP file rather than being folded into this one if/when we pick it up.
- The `[object Object]` memory-filename bug (`.smallcode/memory/[object Object]-<hash>.md`)
  is also separate and still unfixed — happens on every memory write, reproduced
  13 times in one real session.
- Global `smallcode` command is `npm link`-ed straight to `~/Developer/smallcode`,
  so whichever branch is checked out there is what actually runs — this only
  matters if we start a second bug's branch in the same directory before this one
  is committed (would tangle the two uncommitted diffs together).

## Worktree Context

**Note**: this work was done directly in the main worktree (`~/Developer/smallcode`)
rather than a dedicated feature worktree, which is a deviation from this skill's
mandatory worktree workflow. It started as an exploratory fix during a debugging
session, not a planned WIP task, and grew past the "trivial change" threshold
after the fact. Flagging rather than silently restructuring since there's
uncommitted work in place — consider moving to a proper worktree for any
follow-up work on this branch.

## Work Log

### 2026-07-02

- Found and root-caused the read-guard truncation bug via live trace inspection
  from a real user session (iptv-fix project) hitting an 8.4M-token API failure
- Implemented and tested the fix directly in `~/Developer/smallcode` (npm-linked
  checkout), on branch `fix/read-guard-single-line-truncation`
- Full test suite green (296/296, one unrelated pre-existing hang excluded)
- Forked upstream repo, set up `fork` remote per user's explicit instruction not
  to push to `origin`
- Commit blocked on 1Password interactive signing (user remote) — user chose to
  wait rather than skip signing this once
- Set up the progress worktree (`~/Developer/smallcode-progress`) and WIP stop
  hook in this same session, at the user's request
