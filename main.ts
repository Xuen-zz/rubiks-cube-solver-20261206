// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026"
// (rubiks-cube-solver-01-run-20261206). Herbert Kociemba's two-phase algorithm,
// implemented from the algorithm's published description and written fresh for this
// competition. Node 22 runs `node /bot/main.ts`; plain JavaScript, no dependencies,
// nothing installed. Reads only MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR. Deterministic:
// search budgets are node counts, never the wall clock; no Date.now / Math.random.
//
// How it works: phase 1 drives the cube into the G1 subgroup (edges and corners
// oriented, middle edges in the middle layer) using the (flip, twist, slice)
// coordinates with BFS pruning tables; phase 2 solves inside G1 using the corner /
// UD-edge / middle-edge permutation coordinates with their own pruning tables.
// Phase-1 depths are tried outward (up to 12); short totals first (14-19), then
// longer totals (20-26) over all collected G1 states, best-first by lower bound.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented from the
// algorithm's published description. Written fresh in this session; no code reused
// from any earlier entry. The kit's cube.mjs is used ONLY as a test oracle.
//
// Cube model: cubie representation. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7),
// edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). A state is cp/co/ep/eo arrays:
// cp[i] = which cubie sits at position i, co[i] its twist (0..2); ep/eo likewise.
// A face turn is a clockwise quarter turn as seen looking at that face. Move number
// m = face*3 + power, face order U,R,F,D,L,B, power 0 = quarter, 1 = half, 2 = prime.

const FACES = 'URFDLB';

// The six face turns, as cubie permutations and orientation deltas, derived from the
// cube's geometry (which corner/edge each face turn cycles, and how it twists them).
// For a turn M applied to a state S, the cubie now at position `to` is the one M
// brings there, twisted by M's delta: cp'[to] = S.cp[M.cp[to]] etc.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCube(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Apply one face turn (face 0..5, clockwise quarter) to state s, in place.
function applyFace(s, f) {
  const mv = BASIC[f];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = mv.cp[to];
    cp[to] = s.cp[from];
    co[to] = (s.co[from] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mv.ep[to];
    ep[to] = s.ep[from];
    eo[to] = (s.eo[from] + mv.eo[to]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}

// Apply move number m (face*3+power) to state s, in place.
function applyMove(s, m) {
  const f = (m / 3) | 0;
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) applyFace(s, f);
}

function applyMoves(s, moves) {
  for (const m of moves) applyMove(s, m);
  return s;
}

// ---- facelet string (Kociemba order U,R,F,D,L,B, 9 facelets each, row by row) ----
// Net positions of each cubie's facelets, from the documented net: facelet index =
// 9*faceIndex + (row-major position 1..9). Corner i lists its U/D facelet first.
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

function toFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  }
  return out.join('');
}

// Parse a 54-letter facelet string into a cubie state, or null when it names no cube.
function fromFacelets(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[CORNER_FACELET[i][ori]] !== 'U' && str[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = str[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = str[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === str[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]], b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== str) return null;
  return c;
}

// Parse a move string ("U R2 F' ...") into move numbers, or null on a bad token.
function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ================= Coordinates =================
// Phase 1: flip (edge orientation, 2048), twist (corner orientation, 2187),
// slice (which 4 of the 12 edge slots hold middle-layer edges, C(12,4)=495),
// ranked so the solved cube is 0.
// Phase 2 (inside G1): corner permutation (40320), UD-edge permutation (40320),
// middle-edge permutation (24). All solved coordinates are 0.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 4; k++) C[n][k] = k === 0 ? 1 : n === 0 || n < k ? 0 : C[n - 1][k - 1] + C[n - 1][k];
}

function encodeFlip(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f |= eo[i] << i;
  return f;
}
function decodeFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function encodeTwist(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function decodeTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function encodeSlice(ep) {
  // Rank the 4 slots holding middle-layer edges so the solved cube is 0: mirror
  // the slot numbers (slot i -> 11-i) and rank the mirrored combination.
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  const r0 = 11 - p[3], r1 = 11 - p[2], r2 = 11 - p[1], r3 = 11 - p[0];
  return C[r0][1] + C[r1][2] + C[r2][3] + C[r3][4];
}
function decodeSlice(rank) {
  const r = new Array(4);
  for (let j = 3; j >= 0; j--) {
    let n = j;
    while (C[n + 1][j + 1] <= rank) n++;
    r[j] = n;
    rank -= C[n][j + 1];
  }
  const p = [11 - r[3], 11 - r[2], 11 - r[1], 11 - r[0]];
  const ep = new Array(12);
  let u = 0;
  for (let i = 0; i < 12; i++) {
    if (i === p[0] || i === p[1] || i === p[2] || i === p[3]) ep[i] = 8 + p.indexOf(i);
    else ep[i] = u++;
  }
  return ep;
}
const SLICE_SOLVED = 0;

// Lehmer-code permutation rank / unrank for an array of distinct values 0..n-1.
function encodePerm(a) {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function decodePerm(rank, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rank / f) | 0;
    rank %= f;
    a[i] = avail.splice(d, 1)[0];
  }
  return a;
}
function encodeCornPerm(cp) { return encodePerm(cp); }
function encodeEdgePerm8(ep) { return encodePerm(ep.slice(0, 8)); }
function encodeSlicePerm(ep) { return encodePerm(ep.slice(8).map((v) => v - 8)); }

// ================= Move tables (built by simulating each move on a cubie state) =================
// FM[f*18+m], TM[t*18+m], SM[s*18+m]: phase-1 coordinate after move m.
// CPM[p*10+mi], EPM[p*10+mi], SPM[s*10+mi]: phase-2 coords after phase-2 move mi.
// Phase-2 moves (10): U,U2,U', D,D2,D', R2,L2,F2,B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TABLES = null;

function buildTables() {
  if (TABLES) return TABLES;
  const FM = new Uint16Array(2048 * 18);
  const TM = new Uint16Array(2187 * 18);
  const SM = new Uint16Array(495 * 18);
  const CPM = new Uint16Array(40320 * 10);
  const EPM = new Uint16Array(40320 * 10);
  const SPM = new Uint16Array(24 * 10);
  let s;
  for (let f = 0; f < 2048; f++) {
    const eo = decodeFlip(f);
    for (let m = 0; m < 18; m++) {
      s = solvedCube(); s.eo = eo.slice(); applyMove(s, m);
      FM[f * 18 + m] = encodeFlip(s.eo);
    }
  }
  for (let t = 0; t < 2187; t++) {
    const co = decodeTwist(t);
    for (let m = 0; m < 18; m++) {
      s = solvedCube(); s.co = co.slice(); applyMove(s, m);
      TM[t * 18 + m] = encodeTwist(s.co);
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const ep = decodeSlice(sl);
    for (let m = 0; m < 18; m++) {
      s = solvedCube(); s.ep = ep.slice(); applyMove(s, m);
      SM[sl * 18 + m] = encodeSlice(s.ep);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const cp = decodePerm(p, 8);
    for (let mi = 0; mi < 10; mi++) {
      s = solvedCube(); s.cp = cp.slice(); applyMove(s, P2MOVES[mi]);
      CPM[p * 10 + mi] = encodeCornPerm(s.cp);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const ep8 = decodePerm(p, 8);
    for (let mi = 0; mi < 10; mi++) {
      s = solvedCube(); s.ep = ep8.concat([8, 9, 10, 11]); applyMove(s, P2MOVES[mi]);
      EPM[p * 10 + mi] = encodeEdgePerm8(s.ep);
    }
  }
  for (let p = 0; p < 24; p++) {
    const mid = decodePerm(p, 4).map((v) => v + 8);
    for (let mi = 0; mi < 10; mi++) {
      s = solvedCube(); s.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(mid); applyMove(s, P2MOVES[mi]);
      SPM[p * 10 + mi] = encodeSlicePerm(s.ep);
    }
  }
  TABLES = { FM, TM, SM, CPM, EPM, SPM };
  return TABLES;
}

// ================= Pruning tables (BFS from solved over coordinate pairs) =================
function bfsPair(sizeA, sizeB, moveA, moveB, nMoves) {
  const N = sizeA * sizeB;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  let maxd = 0;
  while (head < tail) {
    const st = q[head++];
    const d = dist[st];
    const a = (st / sizeB) | 0, b = st % sizeB;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
      if (dist[ns] === -1) {
        dist[ns] = d + 1;
        if (d + 1 > maxd) maxd = d + 1;
        q[tail++] = ns;
      }
    }
  }
  return { dist, maxd, filled: tail };
}

let PRUN = null;
function buildPruning() {
  if (PRUN) return PRUN;
  const T = buildTables();
  // Phase 1: (twist,flip), (slice,twist), (slice,flip); solved pair is index 0 in
  // every table (all solved coordinates are 0).
  const tf = bfsPair(2187, 2048, T.TM, T.FM, 18);
  const st = bfsPair(495, 2187, T.SM, T.TM, 18);
  const sf = bfsPair(495, 2048, T.SM, T.FM, 18);
  const sc = bfsPair(24, 40320, T.SPM, T.CPM, 10);
  const se = bfsPair(24, 40320, T.SPM, T.EPM, 10);
  PRUN = {
    TF: tf.dist, ST: st.dist, SF: sf.dist, SC: sc.dist, SE: se.dist,
    stats: {
      twistFlip: { max: tf.maxd, filled: tf.filled, total: 2187 * 2048 },
      sliceTwist: { max: st.maxd, filled: st.filled, total: 495 * 2187 },
      sliceFlip: { max: sf.maxd, filled: sf.filled, total: 495 * 2048 },
      sliceCorn: { max: sc.maxd, filled: sc.filled, total: 24 * 40320 },
      sliceEdge: { max: se.maxd, filled: se.filled, total: 24 * 40320 },
    },
  };
  return PRUN;
}

// Phase-1 lower bound for (flip, twist, slice): the max of the three pair tables
// (each a BFS distance from the solved pair, hence admissible).
function p1Bound(flip, twist, slice) {
  const P = PRUN;
  const a = P.TF[twist * 2048 + flip];
  const b = P.ST[slice * 2187 + twist];
  const c = P.SF[slice * 2048 + flip];
  return Math.max(a < 0 ? 99 : a, b < 0 ? 99 : b, c < 0 ? 99 : c);
}
function p2Bound(corn, edge, slice) {
  const P = PRUN;
  const a = P.SC[slice * 40320 + corn];
  const b = P.SE[slice * 40320 + edge];
  return Math.max(a < 0 ? 99 : a, b < 0 ? 99 : b);
}

// ================= Search =================
// Node-count budget only (never the wall clock): deterministic across runs.
let NODES = 0;
let BUDGET = 0;
let OVER = false;

function p1Coords(s) {
  return { flip: encodeFlip(s.eo), twist: encodeTwist(s.co), slice: encodeSlice(s.ep) };
}
function p2Coords(s) {
  return { corn: encodeCornPerm(s.cp), edge: encodeEdgePerm8(s.ep), slice: encodeSlicePerm(s.ep) };
}

// Enumerate G1 states reachable in exactly `depth` phase-1 moves from (flip,twist,slice).
// Calls emit(path) for each (path copied by emit). Prunes with the phase-1 bound and
// the standard move-order rules (never the same face twice running; of an opposite
// pair, only the U/R/F-first order, so UD and DU are not both tried).
function enumP1(flip, twist, slice, depth, prevFace, path, emit) {
  if (OVER) return;
  if (++NODES > BUDGET) { OVER = true; return; }
  if (depth === 0) {
    if (flip === 0 && twist === 0 && slice === SLICE_SOLVED) emit(path.slice());
    return;
  }
  if (p1Bound(flip, twist, slice) > depth) return;
  const T = TABLES;
  // Hoist the per-coordinate table base offsets out of the move loop: the three
  // multiplications were recomputed for every move of every node.
  const fBase = flip * 18, tBase = twist * 18, sBase = slice * 18;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace || f === prevFace - 3) continue;
    path.push(m);
    enumP1(T.FM[fBase + m], T.TM[tBase + m], T.SM[sBase + m], depth - 1, f, path, emit);
    path.pop();
    if (OVER) return;
  }
}

// Depth-limited DFS inside G1. Returns the phase-2 move list (in `path`) or null.
function dfsP2(corn, edge, slice, depth, prevFace, path) {
  if (OVER) return null;
  if (++NODES > BUDGET) { OVER = true; return null; }
  if (depth === 0) return corn === 0 && edge === 0 && slice === 0 ? path : null;
  if (p2Bound(corn, edge, slice) > depth) return null;
  const T = TABLES;
  // Same hoisting as in enumP1: base offsets computed once per node, not per move.
  const cBase = corn * 10, eBase = edge * 10, sBase = slice * 10;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const f = (m / 3) | 0;
    if (f === prevFace || f === prevFace - 3) continue;
    path.push(m);
    const r = dfsP2(T.CPM[cBase + mi], T.EPM[eBase + mi], T.SPM[sBase + mi], depth - 1, f, path);
    if (r) return r;
    path.pop();
    if (OVER) return null;
  }
  return null;
}

// Solve one cube. Returns a move list, or null when the node budget runs out.
// Strategy: iterate phase-1 depth d1 outward; at each d1 collect the fresh G1 states
// (deduped against shorter depths), try short totals first (Phase A), then longer
// totals over all collected states (Phase B).
function solveCube(cube, budget) {
  buildTables();
  buildPruning();
  const start = p1Coords(cube);
  const lb1 = p1Bound(start.flip, start.twist, start.slice);
  const seen = new Set();
  const all = [];
  const nodes0 = NODES;
  BUDGET = nodes0 + budget;
  OVER = false;
  const freshAt = (d1) => {
    const fresh = [];
    enumP1(start.flip, start.twist, start.slice, d1, -1, [], (path) => {
      const st = cloneCube(cube);
      applyMoves(st, path);
      const p2 = p2Coords(st);
      const key = (p2.corn * 40320 + p2.edge) * 24 + p2.slice;
      if (seen.has(key)) return;
      seen.add(key);
      fresh.push({ d1, path, corn: p2.corn, edge: p2.edge, slice: p2.slice,
                   lb2: p2Bound(p2.corn, p2.edge, p2.slice) });
    });
    fresh.sort((a, b) => a.lb2 - b.lb2);
    return fresh;
  };
  const tryTotals = (states, totals) => {
    for (const total of totals) {
      for (const s of states) {
        if (s.d1 + s.lb2 > total) break;
        const sol = dfsP2(s.corn, s.edge, s.slice, total - s.d1, -1, []);
        if (sol) return s.path.concat(sol);
        if (OVER) return null;
      }
    }
    return null;
  };
  for (let d1 = lb1; d1 <= 12; d1++) {
    const fresh = freshAt(d1);
    if (fresh.length > 0) {
      const sol = tryTotals(fresh, [14, 15, 16, 17, 18, 19]);
      if (sol) return { moves: sol, nodes: NODES - nodes0 };
      if (OVER) return null;
      all.push(...fresh);
      if (all.length > 60000) {
        all.sort((a, b) => (a.d1 + a.lb2) - (b.d1 + b.lb2));
        all.length = 60000;
      }
    }
    if (OVER) return null;
  }
  all.sort((a, b) => (a.d1 + a.lb2) - (b.d1 + b.lb2));
  const sol = tryTotals(all, [20, 21, 22, 23, 24, 26]);
  if (sol) return { moves: sol, nodes: NODES - nodes0 };
  return null;
}

function resetNodeCounter() { NODES = 0; }
function nodeCount() { return NODES; }

// ---- Entry driver (program/v1) ----
// Reads /input/<id>/cube.txt for every instance, writes /output/<id>/solution.txt
// (a move string in the half-turn metric, e.g. "U R2 F' ..."). A cube that cannot
// be parsed or solved within its node budget still gets a (valid, empty) answer.
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const PER_CUBE_BUDGET = 60000000;
const GLOBAL_BUDGET = 300000000;
const FALLBACK_BUDGET = 2000000;

buildTables();
buildPruning();
for (const id of readdirSync(INPUT_DIR).sort()) {
  let text = '\n';
  try {
    const cube = fromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
    if (cube) {
      const budget = GLOBAL_BUDGET - nodeCount() > PER_CUBE_BUDGET ? PER_CUBE_BUDGET : FALLBACK_BUDGET;
      const res = solveCube(cube, budget);
      if (res) text = res.moves.map(moveName).join(' ') + '\n';
    }
  } catch {
    // Keep the answer valid (empty) rather than failing the whole set.
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
}
