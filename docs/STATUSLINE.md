# Per-session status from your status line

Each session row can show what your Claude Code status line shows: the model,
how full the context window is, the cost so far and the git branch. Claude
Code gives that information only to the status line script, once per render,
so the script has to pass it on. Command Center reads what the script leaves
behind and never asks Claude Code itself.

The installer offers `bin/cc-statusline`, a small status line that does all of this
(`bun scripts/install-statusline.ts`, taken out with `--remove`). It is only set for an
account that has no status line yet. The rest of this page is for adding the same to one
of your own.

## What the script writes

One small JSON file per session, replaced atomically on every render:

```
<account dir>/session-status/<session id>.json
```

```json
{"sessionId":"1a2b3c4d-...","model":"Opus","ctxPct":28.4,"cost":6.42,"cwd":"/home/you/code/storefront","branch":"main","updatedAt":1795892147.35}
```

`<account dir>` is `CLAUDE_CONFIG_DIR`, or `~/.claude` for the default
account. `updatedAt` is in seconds. The server reads only `model`, `ctxPct`,
`cost`, `branch` and `updatedAt`, validates them, joins on the `sessionId`
that `claude agents --json --all` reports, and puts the result in the state
as `session.line`. A file over 4 KB, or one that does not parse, is ignored.

Weekly and 5-hour usage still come from `usage-limits.tsv` in the same
directory (five tab-separated columns: time, 5-hour %, 7-day %, and the two
reset times).

## Adding it to a status line script

In a bash status line that already has the status JSON in `$input`, and
`$model`, `$ctx`, `$cost`, `$dir` and `$branch` worked out for display:

```bash
sid=$(jq -r '.session_id // "-"' <<<"$input")
if [[ $sid != "-" && $sid =~ ^[A-Za-z0-9._-]{1,80}$ ]]; then
  {
    sdir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/session-status"
    mkdir -p "$sdir" &&
      jq -cn --arg id "$sid" --arg model "$model" --arg ctx "$ctx" --arg cost "$cost" --arg cwd "$dir" --arg branch "${branch:-}" \
        '{sessionId: $id, model: $model, ctxPct: (try ($ctx | tonumber) catch null), cost: (try ($cost | tonumber) catch null), cwd: $cwd,
          branch: (if $branch == "" then null else $branch end), updatedAt: now}' >"$sdir/.$sid.$$.tmp" &&
      mv -f "$sdir/.$sid.$$.tmp" "$sdir/$sid.json"
    # Now and then, drop snapshots older than a week.
    ((RANDOM % 64 == 0)) && find "$sdir" -maxdepth 1 -type f \( -name '*.json' -o -name '.*.tmp' \) -mtime +7 -delete
  } >/dev/null 2>&1 || true
fi
```

The block prints nothing, so the visible status line stays as it was, and it
cannot fail the script. It costs one `jq` and one `mv` per render (about 4 ms).
The fields come from the status line JSON documented at
<https://code.claude.com/docs/en/statusline.md>: `session_id`,
`model.display_name`, `context_window.used_percentage`, `cost.total_cost_usd`
and `workspace.current_dir`.

## Staleness

A status line draws only while its session is rendering. A session that sits
idle keeps its last snapshot, so the page shows the snapshot's age in the
terminal bar and dims the line once it is more than five minutes old.
