# Notes for coding agents

The rules for this repository are in [`docs/entwicklung.md`](docs/entwicklung.md) and [`docs/mitwirken.md`](docs/mitwirken.md), in German, for people and
agents alike. [`CLAUDE.md`](CLAUDE.md) is the short entry point: where to look and what must never happen. Both
apply to every agent, not only Claude.

The steps for recurring tasks are the skills in [`.agents/skills`](.agents/skills) (`.claude/skills` links there); other agents follow the same
files. From [Werkbank](https://github.com/Speicherstadt/werkbank) (synced via `.agents/skills/.werkbank.json`, changes there; project-specific additions live in an optional `projekt.md` next to `SKILL.md`): `beitrag` (branch, commits, draft pull request, then the checks it needs, see `docs/mitwirken.md`: Welche Prüfungen nötig sind), `beitrag-pruefen` (wanted, sources, simplest solution, rules: contributors check their own pull request first, maintainers and collaborators then judge it), `board-pflegen` (the roadmap board on GitHub), `design-pruefen` (audit of the interface or review of a UI pull request against `DESIGN.md`, screenshots and accessibility, in two isolated views), `doku-pruefen` (review of the Markdown in a pull request: matches code and sources, short, every rule in one place), `fehler-eingrenzen` (find the cause of a bug through a check that fails on it first), `fork-pushen` (push to someone else's fork, from the cloud through a session with the fork as source), `issue-schreiben`, `prs-abarbeiten` (all open pull requests as a ranking from easiest to merge, then one by one), `release` (choose and check a release, trigger it only with the maintainer's approval), `sicherheit-pruefen` (independent security check with failing attack test, or as audit), `tdd-review` (independent review, a finding needs a failing test) and `vorhaben-klaeren` (question the person about a plan until no decision is open, before building).
From this project: `checks` (checks with and without Bun), `pr-screenshots`, `belegvorlage` (own
Typst layouts for documents, with the field contract), `jahreswerte` (official yearly values, ERiC and laws after a
`jahreswerte` issue), `schnellsuche-erweitern` (a new group, field or action in the quick search), `tastenkuerzel-hinzufuegen` (a new or changed keyboard shortcut, only through `useTastenkuerzel`) and `anbindung-hinzufuegen` (a new bank format or payment provider, through an API adapter or a file).

## Skills

Weitere aus der Werkbank: `sicherheitsmeldungen` (private Meldungen über GitHub finden und beheben).

Weitere aus der Werkbank: `funde-sichten` (ob aus einem Nebenfund ein Issue wird).
