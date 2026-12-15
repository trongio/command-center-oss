# Contributing

Issues and pull requests are welcome. For anything larger than a fix, open an issue first so nobody
builds something that will not be merged.

```bash
bun install
just demo          # sample data on http://127.0.0.1:8430, never runs claude; just demo-url prints the link
just check         # types, lint, tests, build, shell scripts
```

- Read [CLAUDE.md](CLAUDE.md): it is written for coding agents, and its rules are the project's rules.
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the data flow and [docs/SECURITY.md](docs/SECURITY.md)
  what must stay true.
- Work in demo mode or with `COMMAND_CENTER_DIR` set to a folder of your own (`mktemp -d`), not against your own install.
- Anything in the request path, the updater or the installer needs a test that shows what it refuses.
- Dependencies are pinned to exact versions at least two weeks old. Say in the pull request why a new one
  is worth it.
- No personal data in code, docs or screenshots. Screenshots come from demo mode.
- Plain words, and no em dash.

By contributing you agree that your contribution is licensed under the Apache License 2.0 (section 5 of
[LICENSE](LICENSE)).

Every commit on `main` is run by installs that update themselves. Merges are therefore made and signed by
a maintainer on their own machine (docs/UPDATES.md), not with GitHub's merge button.
