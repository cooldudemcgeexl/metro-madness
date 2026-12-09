# Metro Madness

Plan a one-day visit to every Metro St. Louis transit center by bus and MetroLink, searched
against the real GTFS timetable.

This is a pnpm monorepo:

| Package                              | What it is                                                                                                                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/router`](packages/router) | `@metro-madness/router`: the routing library. GTFS → travel profiles (Connection Scan), and the tour search. Works for any GTFS system. See its [algorithm doc](packages/router/docs/algorithm.md). |
| [`apps/web`](apps/web)               | `@metro-madness/web`: the React + TypeScript + Zustand + Tailwind app, plus Metro St. Louis's dataset config and GTFS feed.                                                                         |

## Develop

```sh
pnpm install
pnpm dev            # the web app, http://localhost:5173
pnpm check          # typecheck (all packages) + lint + format check
pnpm lint           # oxlint (pnpm lint:fix to apply safe fixes)
pnpm format         # oxfmt, including Tailwind class sorting
pnpm test:routes    # search Metro's dataset and check the best tours leg by leg; args: [wk|sat|sun] [budgetMs]
pnpm build          # production build of the web app → apps/web/dist
```

VS Code: install the recommended Oxc extension. The workspace settings make it the formatter for
this repo and format on save.

## Layout

```
packages/router/
  src/              the library (see its README for the module map)
  docs/             algorithm.md, data-format.md
apps/web/
  src/              the app: components/, store/ (Zustand), lib/plan.ts (settings → router), engine/ (search worker)
  scripts/          buildData.ts (Metro dataset config), hubs.ts (transit centers), checkRoutes.ts
  public/data/      the built dataset, served with the app
  data/gtfs_raw/    Metro's GTFS feed, input to the build
```

## Refresh the schedule data

A GitHub Actions workflow, [update-gtfs.yml](.github/workflows/update-gtfs.yml), does this every
Monday. It downloads Metro's feed. If the contents changed, it rebuilds the dataset, runs
`test:routes` for all three service days, typechecks, lints and builds the app, then commits to
`main`. Amplify deploys from that push. If any check fails, nothing is committed and the failed run
shows in the Actions tab. Run it by hand from the Actions tab ("Run workflow"; tick "force" to
rebuild an unchanged feed).

To do the same locally:

```sh
pnpm data:update    # download the feed; replaces apps/web/data/gtfs_raw only if the contents changed
pnpm data:build     # rebuild apps/web/public/data (about 15 s)
pnpm test:routes    # check the best tours leg by leg
```

`data:update` records the copy it saved in `apps/web/data/feed.json`, comparing the feed's file
contents because Metro regenerates the zip (and its Last-Modified header) every few minutes.
`data:build` needs no edits when the feed changes:

- Sample dates: the first typical weekday, Saturday and Sunday on or after the download date.
  "Typical" means the set of services that runs on most such dates in the feed, so holidays and
  short temporary schedules are skipped.
- MetroBus Illinois routes (shown with an "IL" prefix): bus routes that serve Illinois hubs and no
  Missouri hub.
- Hubs: [`apps/web/scripts/hubs.ts`](apps/web/scripts/hubs.ts) lists GTFS stop ids. If Metro
  renumbers a stop, the build stops with "hub XYZ: unknown stop 1234", and the weekly workflow
  fails before committing. Fix the id in `hubs.ts`.

## Deploy

Hosted on AWS Amplify. Connect the repository in the Amplify console and it picks up
[amplify.yml](amplify.yml): Node from `.nvmrc`, pnpm from `packageManager` in `package.json`, then
`pnpm build`, publishing `apps/web/dist`.

The build is fully static (about 36 MB, mostly the schedule data). Amplify does not run the data
pipeline; the weekly workflow commits `apps/web/public/data` when the feed changes.
