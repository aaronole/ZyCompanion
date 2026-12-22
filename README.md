# ZyCom(panion)

Battle Frontier tools built on Zygarden's API: **Player History** (a trainer's cycle / Battle Tower / Worlds rounds with team sprites) and **Meta Usage** (usage and winrate per Pokémon, by meta, tier and region).

Static site, no build step. To publish: put every file in the repo root, then Settings → Pages → deploy from the `main` branch, `/ (root)`.

Each new cycle: edit `config.js` only (`CYCLE_LABEL`, the `TOURNAMENTS` ids, and the limited-cup names in `METAS`).
