# Rubik's Cube solver — make.fun bounty entry

Entry for **"Build the best Rubik's Cube solver, 6 December 2026"**
(`rubiks-cube-solver-01-run-20261206`), $150 in USDC, top 50 paid.

## What it is

One self-contained program, `main.ts` (plain JavaScript, no dependencies, nothing
installed). Node 22 runs `node /bot/main.ts`. It reads every instance's
`/input/<id>/cube.txt` (54-letter facelet string, Kociemba order U/R/F/D/L/B) and
writes `/output/<id>/solution.txt` — a move string in the half-turn metric
(`U`, `U2`, `U'` each count as one move). The whole set of 10 cubes is solved in
one run, inside the 60-second wall.

## Algorithm

Herbert Kociemba's two-phase algorithm, implemented from the algorithm's published
description:

- **Phase 1** drives the cube into the G1 subgroup (all edges and corners
  oriented, middle-layer edges in the middle layer), tracked with the
  (flip 2048, twist 2187, slice 495) coordinates and three BFS pruning tables
  (twist-flip, slice-twist, slice-flip).
- **Phase 2** solves inside G1 with the (corner permutation 40320, UD-edge
  permutation 40320, middle-edge permutation 24) coordinates and two BFS pruning
  tables (slice-corner, slice-edge).
- All move tables are derived from the cube's geometry (face-turn permutations
  applied to coordinate states); all pruning tables are BFS distances from the
  solved state, hence admissible lower bounds.
- Search: phase-1 depths tried outward (up to 12, the phase-1 diameter). G1
  states are collected per depth, deduplicated, sorted by phase-2 lower bound;
  short totals are tried first (14–19 moves), then longer totals (20–26) over
  all collected states, best-first.

## Determinism

Two runs write byte-identical output: search budgets are node counts, never the
wall clock. No `Date.now()`, no `Math.random()`, no clock reads at all. Only
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` are read.

## Verification (local, kit's official checker)

| Set | Score | Solved | Moves | Time |
| --- | --- | --- | --- | --- |
| practice (kit) | **658,050** | 10/10 | 19–21 | ~5 s |
| random set 1 (kit generator, 16–18 move scrambles) | 689,285 | 10/10 | 14–20 | ~5 s |
| random set 2 (same) | 655,654 | 10/10 | 19–20 | ~6 s |

House baseline (two-phase 1.0.0) scores 564,967 on the practice set. This entry
beats it by ~93,000 points there, and by ~90,000–124,000 on the random sets.

## Files

- `main.ts` — the whole solver + entry driver (~20 KB)
- `LICENSE` — MIT
