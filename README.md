[![make.fun entry](https://img.shields.io/badge/make.fun-entry-blue)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver — Kociemba two-phase, six views

A short, deterministic Rubik's Cube solver written in plain TypeScript
(`main.ts`, Node 22, no dependencies). It reads the ten scrambled cubes
from `/input/i001..i010/cube.txt` and writes a solving move string for each
one to `/output/<id>/solution.txt`.

## How it works

The solver is Herbert Kociemba's two-phase algorithm, implemented from
scratch:

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  (all corners and edges oriented, middle-slice edges in place) by iterative
  deepening over the phase-1 depth, cheapest levels first.
- **Phase 2** finishes the cube inside that subgroup. Every phase-1
  solution found is tried with the shortest phase-2 tail first, and the
  best total is kept.
- **Six views**: the search runs for all three choices of the up/down axis,
  and for both the scramble and its inverse (NISS), keeping the shortest
  solution over all six.
- **Pruning tables built at runtime** by breadth-first search, so the
  repository ships no lookup tables: twist, flip, slice, corner/edge
  permutation coordinates, plus a joint `(twist, flip)` table that tightens
  the phase-1 bound.
- **Deterministic budgets**: every search is cut off by a fixed node count,
  never by the wall clock, so two runs produce byte-identical output.
  A phase-2 attempt that does not finish within a small node cap is
  abandoned so the search can move on to the next phase-1 solution.
- **Fallback**: if the deep search finds nothing for a cube, a first-solution
  search (at most 22 moves) guarantees a valid answer.

## Local results (practice set)

| cube | moves | cube | moves |
|------|-------|------|-------|
| i001 | 16 | i006 | 19 |
| i002 | 17 | i007 | 20 |
| i003 | 18 | i008 | 19 |
| i004 | 22 | i009 | 20 |
| i005 | 19 | i010 | 20 |

Average 19.0 moves, practice score **689,753** (house baseline: 564,967),
about 35–37 s wall for all ten cubes, byte-identical across runs.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input dir> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts
```

## Licence

MIT.
