# AGENTS.md

Instructions for AI coding agents (Claude Code or otherwise) working in this repository.

## What this repo is

A [Quarto](https://quarto.org) book/course site for a Time Series Analysis class. Each top-level
topic directory (`stationarity/`, `smoothing/`, `outliers/`, `frequency/`, ...) holds `.qmd`
chapter sources, notebooks, and any supporting data/assets for that topic. `_quarto.yml` defines
the book structure and render options. `docs/` is the rendered, committed build output served by
GitHub Pages — it is generated, not hand-edited.

## Rendering

- **Don't render unless the user asks.** The user follows incremental changes with
  `quarto preview`, and builds (`quarto render`) themselves or asks for a build, usually right
  before pushing. After editing a `.qmd`, `.ipynb`, or `_quarto.yml`, just leave the source
  changed: no `quarto render`, single-file or full-book, and no syncing of `docs/` by hand. That
  `docs/` lags behind the sources between builds is expected.
- `quarto preview` doesn't execute `.ipynb` chapters either: it shows the outputs already stored
  in the notebook. So after changing a notebook's code, still execute the notebook (e.g.
  `jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.kernel_name=python3 file.ipynb`
  from the notebook's own directory) so its stored outputs are up to date. Notebooks that write
  files as a side effect (e.g. `lags/lags_TA.ipynb` rewrites the `hummus*_warped.wav` files) will
  dirty those files; restore them with `git checkout --` if they're unrelated to your change.
- Never hand-edit files under `docs/`; it's build output.

When the user does ask for a build:

- Adding, removing, or reordering a chapter in `_quarto.yml`'s book nav changes the sidebar baked
  into *every* page, so it needs a full `quarto render` (no path argument); rendering just the new
  page leaves every other page's sidebar stale. Otherwise, a single-file
  `quarto render path/to/file` is enough if that's all that changed.
- A render, even of a single file, can touch repo-wide generated files unrelated to the change
  (`docs/index.html`, `docs/search.json`, new hashed files under `docs/site_libs/`, other pages
  re-rendered by a newer Quarto). Check `git status` afterwards and revert what's unrelated, so
  the diff stays scoped.
- A full render deletes the built output of pages that aren't in the book nav, even if other pages
  link to them. Known case: `stationarity/dickey-fuller.qmd` (linked from
  `stationarity/practice_ARIMA.ipynb`). After a full render, rebuild it with its own profile
  (`_quarto-notes.yml`): `quarto render stationarity/dickey-fuller.qmd --profile notes`. It
  carries its own styles in `docs/stationarity/dickey-fuller_files/libs/`, so it needs nothing
  from `docs/site_libs/`: files there that the render deletes are unused leftovers of older Quarto
  versions, and can go.

## Interactive widgets

Before building any interactive widget, lab, or visualization for a page, read the skill at
[archive/agent-notes/skills/widget-making/SKILL.md](archive/agent-notes/skills/widget-making/SKILL.md)
(also reachable via `.claude/skills/widget-making`). It documents the two widget patterns already
used across this site (inline `{=html}` demos vs. standalone iframe-embedded labs), their file
layout, styling and accessibility conventions, and the engine/app/data separation used for
anything complex enough to need tests.

## Agent notes and skills

`archive/agent-notes/` is where durable, repo-specific notes for agents — including skills — are
kept so future sessions don't have to rediscover them by re-reading the whole site. Skills live
under `archive/agent-notes/skills/<name>/SKILL.md`; `.claude/skills/<name>` is a symlink into that
directory so Claude Code can discover and load them. When you learn something broadly useful
about this repo's conventions while doing a task, consider writing it up there rather than letting
it live only in conversation.

## Git conventions

- Only commit when the user explicitly asks.
- Create new commits rather than amending, unless told otherwise.
- Keep commits scoped: don't bundle incidental re-render artifacts (see above) into a commit about
  content changes.
