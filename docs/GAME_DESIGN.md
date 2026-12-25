# Merge Gems — Game Design

## High concept
A cozy browser-based idle puzzle game about opening crates, discovering real-world gemstones, merging matching gems, and growing a personal crystal sanctuary.

## Design pillars
1. Cozy, unhurried play without punitive timers.
2. Meaningful space management on a limited board.
3. Satisfying progression through discoveries, upgrades, and board expansion.
4. Real-world curiosity through concise mineral facts.

## Core loop
1. A crate generator gradually produces a wooden crate.
2. Tapping the generator accelerates it.
3. Opening a crate reveals a random gemstone.
4. Two gems with identical identity and level merge into one of the next level.
5. Gems generate coins over time.
6. Coins buy upgrades and additional board capacity.
7. Discoveries are recorded in a collection journal.

## Prototype rules
- 4×4 board; initially 8 cells unlocked.
- Normal crates contain a random level-one gemstone.
- Gem identity is retained when merging; level is an abstract game-quality tier.
- Each merge awards one Crystal Dust.
- Gems generate passive coins once per second.
- Generator starts at 30 seconds; taps add 3.5% progress.
- Offline earnings are capped at 8 hours.
- Offline crate arrivals accumulate in a reserve counter rather than occupying board cells.

## Scope
First playable: board, crates, merging, passive income, starter upgrades, collection journal, local save, and offline progress. Later: mystery presents, geodes, orders, daily puzzles, special cells, decorations, audio, and save export/import.
