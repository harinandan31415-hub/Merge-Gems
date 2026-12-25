# Merge Gems — Game Design

## High concept
A cozy browser-based idle puzzle game about opening crates, discovering real-world gemstones, merging matching gems, and growing a personal crystal sanctuary.

## Design pillars
1. Cozy, unhurried play without punitive timers.
2. Meaningful space management on a limited board.
3. Satisfying progression through new gem discoveries, upgrades, and board expansion.
4. Real-world curiosity through concise mineral facts.

## Core loop
1. A crate generator gradually produces a wooden crate.
2. Tapping the generator accelerates it.
3. Opening a normal crate reveals Quartz, the starting gem.
4. Two identical gems merge into the next distinct gem in the game's progression.
5. Each gem generates coins over time; later discoveries generate more.
6. Coins buy upgrades and additional board capacity.
7. Discovered gems are recorded in the Encyclopedia.

## Gem progression
Quartz → Amethyst → Citrine → Rose Quartz → Garnet → Peridot → Topaz → Sapphire → Emerald → Ruby.

This is an abstract game progression, not a claim that one mineral naturally transforms into another. The Encyclopedia records a gem only after the player discovers it.

## Prototype rules
- 4×4 board; initially 8 cells unlocked.
- The board is the only place to hold crates and gems.
- Normal crates contain Quartz.
- A matching pair is consumed to create one gem of the next species; gems do not have strength or level values.
- Each successful merge awards one Crystal Dust.
- Gems generate passive coins once per second.
- The generator starts at 30 seconds; taps add 3.5% progress.
- Crate generation pauses whenever all unlocked board cells are occupied. It resumes when a merge or upgrade creates room.
- Offline earnings are capped at 8 hours. Offline crate generation fills available board cells and stops when the board becomes full; no crates are stored in a reserve.
- The desktop interface uses a compact two-column layout. Narrow screens use a stacked layout.

## Scope
First playable: board, crates, distinct-gem merging, passive income, starter upgrades, unlocked-only Encyclopedia, local save, and offline progress. Later: mystery presents, geodes, orders, daily puzzles, special cells, decorations, audio, and save export/import.
