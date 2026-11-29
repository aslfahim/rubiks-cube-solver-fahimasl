// Rubik's Cube solver — Kociemba two-phase, written from scratch for make.fun.
// Six views (3 UD axes x {scramble, inverse}), a fixed node budget per cube
// (never the wall clock, so two runs are byte-identical), short-solution
// ladder 17 -> 18 -> 19 -> 20, and a first-solution fallback so every cube
// always gets a valid answer. Pruning tables are built at runtime by BFS;
// the repo ships no lookup tables, keeping it tiny.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const SUFFIX = ['', '2', "'"];
const moveName = (m) => FACES[(m / 3) | 0] + SUFFIX[m % 3];
const invMove = (m) => (m / 3 | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));

// Corner slots URF UFL ULB UBR DFR DLF DBL DRB; edge slots UR UF UL UB DR DF DL DB FR FL BL BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turn face moves as cubie deltas, in U R F D L B order.
// cp/ep: new piece at slot `to` comes from slot cp/ep[to]; co/eo: orientation added there.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube is {cp, co, ep, eo} plain arrays.
const solvedCube = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
const cloneCube = (c) => ({ cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() });

// Apply one basic face turn (face 0..5) to cube c in place.
function turnFace(c, f) {
  const m = BASIC[f];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let t = 0; t < 8; t++) { cp[t] = c.cp[m.cp[t]]; co[t] = (c.co[m.cp[t]] + m.co[t]) % 3; }
  for (let t = 0; t < 12; t++) { ep[t] = c.ep[m.ep[t]]; eo[t] = (c.eo[m.ep[t]] + m.eo[t]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
// Apply move number m (face*3 + power) in place.
function turnMove(c, m) {
  const f = (m / 3) | 0, p = m % 3;
  for (let k = 0; k <= p; k++) turnFace(c, f);
  return c;
}
function applyMoves(c, moves) { for (const m of moves) turnMove(c, m); return c; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Parse a 54-letter Kociemba facelet string into cubies, or null if invalid.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]], b = s[CORNER_FACELET[i][(ori + 1) % 3]], d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === d);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// Inverse of a cube: undoing it returns to solved.
function invertCube(c) {
  const r = solvedCube();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = (2 - c.eo[i]) % 2; }
  return r;
}

// Parse a facelet string under a permuted colour scheme: perm maps standard
// face letters to the letters used in s (identity = the standard scheme).
// A colour-renamed cube is isomorphic to the original one: a move on face F
// of the renamed cube is the move on face perm^-1(F) of the original.
function fromFaceletsScheme(s, perm) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== perm[FACES[i]]) return null;
  const c = solvedCube();
  const seenC = new Set(), seenE = new Set();
  const up = perm.U, dn = perm.D;
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== up && s[CORNER_FACELET[i][ori]] !== dn) ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]], b = s[CORNER_FACELET[i][(ori + 1) % 3]], d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => perm[cc[0]] === a && perm[cc[1]] === b && perm[cc[2]] === d);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => perm[ec[0]] === a && perm[ec[1]] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => perm[ec[0]] === b && perm[ec[1]] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// Relabel faces by a rotation: perm maps old face letter -> new face letter.
// Returns the relabelled cube, and the face map to translate moves back.
function relabelCube(c, perm) {
  // Rebuild via facelets: the facelet string of c, letters mapped through perm.
  const fl = new Array(54);
  for (let i = 0; i < 6; i++) fl[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) fl[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) fl[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  const s = fl.join('').split('').map((ch) => perm[ch]).join('');
  return fromFaceletsScheme(s, perm);
}
// Whole-cube rotations used as UD axes: identity, R becomes U, F becomes U.
// Each entry: perm old->new, and invFace[newFace] = oldFace for mapping moves back.
const AXES = [
  { perm: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' } },
  { perm: { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B' } },
  { perm: { U: 'B', R: 'R', F: 'U', D: 'F', L: 'L', B: 'D' } },
];
for (const ax of AXES) {
  ax.invFace = {};
  for (const [oldF, newF] of Object.entries(ax.perm)) ax.invFace[newF] = oldF;
}
// Translate a move found in the relabelled (view) space back to original faces.
function unmapMove(m, ax) {
  const f = FACES[(m / 3) | 0];
  return FACE_IDX[ax.invFace[f]] * 3 + (m % 3);
}

// ---- coordinates: binomial table, subset-permutation rank / unrank ----
// CnkTable[n][k] = n choose k, n <= 12.
const CnkTable = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) { CnkTable[n][0] = CnkTable[n][n] = 1; for (let k = 1; k < n; k++) CnkTable[n][k] = CnkTable[n - 1][k - 1] + CnkTable[n - 1][k]; }
const Cnk = (n, k) => (k < 0 || k > n || n < 0 ? 0 : CnkTable[n][k]);
const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const rotL = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotR = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Rank the positions+order of pieces start..end inside permutation arr.
// fromEnd scans positions from the end (used for the FR..BR edge group).
// Returns a * fact[k+1] + b where a ranks the combination, b the Lehmer code.
function permRank(arr, start, end, fromEnd) {
  const n = arr.length, k = end - start; // k+1 pieces in the group
  const our = new Array(k + 1).fill(-1);
  let a = 0, b = 0, x = 0;
  if (fromEnd) {
    for (let j = n - 1; j >= 0; j--) {
      if (arr[j] >= start && arr[j] <= end) { a += Cnk(n - 1 - j, x + 1); our[k - x] = arr[j]; x++; }
    }
  } else {
    for (let j = 0; j < n; j++) {
      if (arr[j] >= start && arr[j] <= end) { a += Cnk(j, x + 1); our[x] = arr[j]; x++; }
    }
  }
  for (let j = k; j >= 0; j--) {
    let t = 0;
    while (our[j] !== start + j) { rotL(our, 0, j); t++; }
    b = (j + 1) * b + t;
  }
  return a * fact[k + 1] + b;
}
// Inverse of permRank: write the ranked group into arr. If fill, complete the
// remaining slots with the leftover pieces in increasing order (valid cube);
// otherwise leave them -1 (partial placement, used only for the merge table).
function permUnrank(arr, start, end, fromEnd, index, fill) {
  const n = arr.length, k = end - start;
  const our = new Array(k + 1);
  for (let i = 0; i <= k; i++) our[i] = i + start;
  let b = index % fact[k + 1];
  let a = (index / fact[k + 1]) | 0;
  for (let j = 1; j <= k; j++) {
    let t = b % (j + 1); b = (b / (j + 1)) | 0;
    while (t-- > 0) rotR(our, 0, j);
  }
  for (let j = 0; j < n; j++) arr[j] = -1;
  let x = k;
  if (fromEnd) {
    for (let j = 0; j < n; j++) {
      const c = Cnk(n - 1 - j, x + 1);
      if (a - c >= 0) { arr[j] = our[k - x]; a -= c; x--; }
    }
  } else {
    for (let j = n - 1; j >= 0; j--) {
      const c = Cnk(j, x + 1);
      if (a - c >= 0) { arr[j] = our[x]; a -= c; x--; }
    }
  }
  if (fill) {
    const used = new Set(arr.filter((v) => v >= 0));
    const rest = [];
    for (let p = 0; p < n; p++) if (!used.has(p)) rest.push(p);
    let q = 0;
    for (let j = 0; j < n; j++) if (arr[j] === -1) arr[j] = rest[q++];
  }
  return arr;
}

// Twist (base-3 of co[0..6], 2187) and flip (base-2 of eo[0..10], 2048).
const twistGet = (c) => { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; };
const flipGet = (c) => { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; };
function twistSet(c, v) {
  let p = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; p += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (p % 3)) % 3;
}
function flipSet(c, v) {
  let p = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; p += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = (2 - (p % 2)) % 2;
}
// Coordinate descriptors: how to read/write each coordinate on a cube.
const COORDS = {
  twist: { size: 2187, corners: true, get: (c) => twistGet(c), set: (c, v) => twistSet(c, v) },
  flip: { size: 2048, corners: false, get: (c) => flipGet(c), set: (c, v) => flipSet(c, v) },
  frtobr: { size: 11880, corners: false, get: (c) => permRank(c.ep, 8, 11, true), set: (c, v) => permUnrank(c.ep, 8, 11, true, v, true) },
  urftodlf: { size: 20160, corners: true, get: (c) => permRank(c.cp, 0, 5), set: (c, v) => permUnrank(c.cp, 0, 5, false, v, true) },
  urtodf: { size: 20160, corners: false, get: (c) => permRank(c.ep, 0, 5), set: (c, v) => permUnrank(c.ep, 0, 5, false, v, true) },
  urtoul: { size: 1320, corners: false, get: (c) => permRank(c.ep, 0, 2), set: (c, v) => permUnrank(c.ep, 0, 2, false, v, true) },
  ubtodf: { size: 1320, corners: false, get: (c) => permRank(c.ep, 3, 5), set: (c, v) => permUnrank(c.ep, 3, 5, false, v, true) },
};
// Move table for one coordinate: tab[i*18+m] = coordinate after move m.
function buildMoveTable(name) {
  const cd = COORDS[name];
  const tab = new Int32Array(cd.size * 18);
  const cube = solvedCube();
  for (let i = 0; i < cd.size; i++) {
    for (let f = 0; f < 6; f++) {
      const base = solvedCube();
      cd.set(base, i);
      for (let p = 0; p < 3; p++) { turnFace(base, f); tab[i * 18 + f * 3 + p] = cd.get(base); }
    }
  }
  return tab;
}
const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---- tables: move tables, pruning tables (queue BFS), merge table ----
const N_TWIST = 2187, N_FLIP = 2048, N_FR = 11880, N_URF = 20160, N_URDF = 20160;
const N_SLICE = 495, N_S24 = 24, N_PAR = 2;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;
// Moves allowed after a move of face `last` (6 = none): no same face twice,
// opposite faces only in U<D, R<L, F<B order (the second of an opposite pair
// may not follow the first).
function allowedAfter(last, phase2) {
  const out = [];
  const cand = phase2 ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  for (const m of cand) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, l) => allowedAfter(l, false));
const NEXT2 = Array.from({ length: 7 }, (_, l) => allowedAfter(l, true));

let T = null;
function buildTables() {
  if (T) return T;
  const twist = buildMoveTable('twist');
  const flip = buildMoveTable('flip');
  const fr = buildMoveTable('frtobr');
  const urf = buildMoveTable('urftodlf');
  const urdf = buildMoveTable('urtodf');
  const urul = buildMoveTable('urtoul');
  const ubdf = buildMoveTable('ubtodf');
  // Merge: (URtoUL, UBtoDF) -> URtoDF, or -1 when the two placements clash.
  const merge = new Int32Array(336 * 336);
  const A = solvedCube(), B = solvedCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      for (let i = 0; i < 12; i++) { A.ep[i] = -1; B.ep[i] = -1; }
      permUnrank(A.ep, 0, 2, false, x, false);
      permUnrank(B.ep, 3, 5, false, y, false);
      let bad = false;
      const ep = new Array(12).fill(-1);
      for (let i = 0; i < 12; i++) {
        if (A.ep[i] !== -1) ep[i] = A.ep[i];
        if (B.ep[i] !== -1) { if (ep[i] !== -1 && ep[i] !== B.ep[i]) { bad = true; break; } ep[i] = B.ep[i]; }
      }
      if (bad) { merge[x * 336 + y] = -1; continue; }
      const used = new Set(ep.filter((v) => v >= 0));
      const rest = [];
      for (let p = 0; p < 12; p++) if (!used.has(p)) rest.push(p);
      let q = 0;
      for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = rest[q++];
      merge[x * 336 + y] = permRank(ep, 0, 5, false);
    }
  }
  // Queue-BFS pruning tables.
  const bfs = (size, moves, next) => {
    const tab = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    tab[0] = 0; q[0] = 0;
    let head = 0, tail = 1;
    while (head < tail) {
      const i = q[head++], d = tab[i] + 1;
      for (const m of moves) {
        const j = next(i, m);
        if (tab[j] === 255) { tab[j] = d; q[tail++] = j; }
      }
    }
    return tab;
  };
  const ALL18 = Array.from({ length: 18 }, (_, i) => i);
  const sliceFlip = bfs(N_SLICE * N_FLIP, ALL18, (i, m) => {
    const sl = i % N_SLICE, fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + ((fr[(sl * 24) * 18 + m] / 24) | 0);
  });
  const sliceTwist = bfs(N_SLICE * N_TWIST, ALL18, (i, m) => {
    const sl = i % N_SLICE, tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + ((fr[(sl * 24) * 18 + m] / 24) | 0);
  });
  const sliceUrf = bfs(N_S24 * N_URF * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, s24 = ((i / 2) | 0) % N_S24, c = (i / 2 / N_S24) | 0;
    return (urf[c * 18 + m] * N_S24 + (fr[s24 * 18 + m] % 24)) * 2 + PARITY_MOVE[par][m];
  });
  const sliceUrdf = bfs(N_S24 * N_URDF * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, s24 = ((i / 2) | 0) % N_S24, c = (i / 2 / N_S24) | 0;
    return (urdf[c * 18 + m] * N_S24 + (fr[s24 * 18 + m] % 24)) * 2 + PARITY_MOVE[par][m];
  });
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (fr[(s * 24) * 18 + m] / 24) | 0;
  const fr24Move = new Int32Array(N_S24 * 18);
  for (let s = 0; s < N_S24; s++) for (let m = 0; m < 18; m++) fr24Move[s * 18 + m] = fr[s * 18 + m] % 24;
  // Joint (twist, flip) pruning table: distance to fix both orientations at
  // once (diameter 9). It tightens the phase-1 bound by ~1 over the max of
  // the two slice tables and costs ~0.6 s to build.
  const NT = 2187, NF = 2048;
  const twistFlip = new Uint8Array(NT * NF).fill(255);
  const qq = new Int32Array(NT * NF);
  twistFlip[0] = 0; qq[0] = 0;
  {
    let hh = 0, tt = 1;
    while (hh < tt) {
      const ii = qq[hh++], nd = twistFlip[ii] + 1, tw2 = (ii / NF) | 0, fl2 = ii % NF;
      for (let m = 0; m < 18; m++) {
        const jj = twist[tw2 * 18 + m] * NF + flip[fl2 * 18 + m];
        if (twistFlip[jj] === 255) { twistFlip[jj] = nd; qq[tt++] = jj; }
      }
    }
  }
  T = { twist, flip, fr, urf, urdf, urul, ubdf, merge, sliceFlip, sliceTwist, sliceUrf, sliceUrdf, twistFlip, sliceMove, fr24Move };
  return T;
}

// ---- the search: one view (one UD axis, scramble or inverse) ----
// State shared per cube: node budget, best solution found.
function makeSearcher() {
  const path = new Int8Array(64);
  let spent = 0, stop = false, attSpent = 0, attAbort = false, firstMode = false;
  let best = null, bestLen = 21;
  // Local table aliases: the hot loops below run tens of millions of times.
  const FL = T.flip, TW = T.twist, FR = T.fr, URF = T.urf, URDF = T.urdf;
  const URUL = T.urul, UBDF = T.ubdf, MG = T.merge;
  const SF = T.sliceFlip, ST = T.sliceTwist, SU = T.sliceUrf, SD = T.sliceUrdf;
  const TF = T.twistFlip, SM = T.sliceMove, F24 = T.fr24Move;
  const dist1 = (fl, tw, sl) => Math.max(SF[N_SLICE * fl + sl], ST[N_SLICE * tw + sl], TF[tw * 2048 + fl]);
  const dist2 = (ud, uf, fr24, par) => Math.max(
    SD[(N_S24 * ud + fr24) * 2 + par],
    SU[(N_S24 * uf + fr24) * 2 + par],
  );

  function phase2(depth, togo, ud, uf, fr24, par, last) {
    if (++spent > searcher.budget || ++attSpent > searcher.attCap) { if (attSpent > searcher.attCap) attAbort = true; if (spent > searcher.budget) stop = true; return false; }
    if (togo === 0) return dist2(ud, uf, fr24, par) === 0;
    if (dist2(ud, uf, fr24, par) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, URDF[ud * 18 + m], URF[uf * 18 + m], F24[fr24 * 18 + m], PARITY_MOVE[par][m], (m / 3) | 0)) return true;
      if (stop || attAbort) return false;
    }
    return false;
  }

  function tryPhase2(d1, coords0) {
    if (d1 >= bestLen) return;
    let uf = coords0.urf, frb = coords0.frb, par = coords0.par, urul = coords0.urul, ubdf = coords0.ubdf;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      uf = URF[uf * 18 + m]; frb = FR[frb * 18 + m];
      par = PARITY_MOVE[par][m]; urul = URUL[urul * 18 + m]; ubdf = UBDF[ubdf * 18 + m];
    }
    const ud = MG[urul * 336 + ubdf];
    if (ud < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(ud, uf, frb % 24, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      attSpent = 0; attAbort = false;
      if (phase2(d1, d2, ud, uf, frb % 24, par, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstMode) stop = true;
        return;
      }
      if (stop) return;
      if (attAbort) return; // this G1 state is too hard to finish: move on
    }
  }

  // Exact-depth phase-1 walk: levels are enumerated in increasing depth, so
  // the cheap shallow levels (where short solutions live, d1 = 8..11) are
  // covered completely before the budget is spent on deeper ones. The tree
  // grows ~13x per level, so re-enumerating earlier levels costs only ~8%.
  function phase1(depth, togo, fl, tw, sl, last, coords0) {
    if (++spent > searcher.budget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN2[path[depth - 1]])) tryPhase2(depth, coords0);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, FL[fl * 18 + m], TW[tw * 18 + m], SM[sl * 18 + m], (m / 3) | 0, coords0);
      if (stop) return;
    }
  }

  // Search one view of a cube with a node budget; returns best moves or null.
  // opts: maxLen (longest total accepted), first (stop at the first solution).
  const searcher = {
    budget: 0, attCap: 400,
    run(cube, budget, attCap, opts = {}) {
      const { maxLen = 20, first = false } = opts;
      this.budget = budget; this.attCap = attCap; firstMode = first;
      spent = 0; stop = false; best = null; bestLen = maxLen + 1;
      const frb0 = permRank(cube.ep, 8, 11, true);
      const c0 = {
        flip: flipGet(cube), twist: twistGet(cube),
        frb: frb0,
        slice: (frb0 / 24) | 0,
        par: cornerParity(cube),
        urf: permRank(cube.cp, 0, 5),
        urul: permRank(cube.ep, 0, 2),
        ubdf: permRank(cube.ep, 3, 5),
      };
      for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, c0.flip, c0.twist, c0.slice, 6, c0);
      return { moves: best, len: bestLen, spent };
    },
    get best() { return best; },
    get bestLen() { return bestLen; },
    get spent() { return spent; },
  };
  return searcher;
}

// ---- driver: six views per cube, first-solution fallback, I/O ----
// Total node budget per cube and per-attempt phase-2 cap; tuned on practice.
// 6 views x 10M nodes at ~15M nodes/s is ~40 s of search for 10 cubes.
const PER_CUBE_BUDGET = 60000000;
const ATT_CAP = 400;

function solveCube(cube) {
  buildTables();
  const searcher = makeSearcher();
  const viewBudget = (PER_CUBE_BUDGET / 6) | 0;
  let best = null, bestLen = 99;
  const views = [];
  for (const ax of AXES) {
    views.push({ cube: relabelCube(cube, ax.perm), ax, inv: false });
    views.push({ cube: invertCube(relabelCube(cube, ax.perm)), ax, inv: true });
  }
  for (const v of views) {
    if (bestLen <= 16) break; // near-optimal already: keep the rest of the budget
    const r = searcher.run(v.cube, viewBudget, ATT_CAP, { maxLen: 20 });
    if (r.moves && r.len < bestLen) {
      let moves = r.moves;
      if (v.inv) moves = moves.slice().reverse().map(invMove);
      moves = moves.map((m) => unmapMove(m, v.ax));
      best = moves; bestLen = r.len;
    }
  }
  if (best) {
    // Safety: verify the moves really solve the original cube.
    const check = cloneCube(cube);
    applyMoves(check, best);
    if (isSolved(check)) return best;
    best = null;
  }
  // Fallback: first solution of at most 22 moves, single view, generous budget.
  const fb = searcher.run(cube, 3000000, 100000000, { maxLen: 22, first: true });
  if (fb.moves) {
    const check = cloneCube(cube);
    applyMoves(check, fb.moves);
    if (isSolved(check)) return fb.moves;
  }
  // Last resort (should never happen): the cube itself is valid, so a
  // first-solution search with a bigger budget must find one; if it does not,
  // return an empty string rather than crashing the whole run.
  return fb.moves ?? [];
}

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN_DIR).sort()) {
  const cube = fromFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim());
  const moves = cube ? solveCube(cube) : [];
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

