import { compile, pattern } from "./language.mjs";

const ids = Array.from({ length: 30 }, (_, index) => index + 6);
const row = i => Math.floor(i / 6);
const around = Array.from({ length: 36 }, (_, i) =>
  ids.filter(j => Math.abs(row(i) - row(j)) + Math.abs(i % 6 - j % 6) === 1));
const copyColor = (to, from) => to - to % 10 + from % 10;

function components(kinds, active) {
  const seen = new Set(), parts = [];
  for (const id of active) {
    if (seen.has(id)) continue;
    const part = [id];
    seen.add(id);
    for (const current of part) for (const next of around[current]) {
      if (active.has(next) && kinds[id] === kinds[next] && !seen.has(next)) {
        part.push(next);
        seen.add(next);
      }
    }
    parts.push(part);
  }
  return parts;
}

function longestRun(id, kinds) {
  const length = delta => {
    let i = id, n = 0;
    while (kinds[i + delta] === kinds[id] && (Math.abs(delta) === 6 || row(i + delta) === row(id))) {
      i += delta;
      n++;
    }
    return n;
  };
  return 1 + Math.max(length(1) + length(-1), length(6) + length(-6));
}

function event(part, orb, wave) {
  const cells = part.sort((a, b) => a - b).map(id => [row(id), id % 6]);
  const range = values => Math.max(...values) - Math.min(...values) + 1;
  return {
    wave, cascade: Number(wave > 0), orb, size: part.length, cells,
    width: range(cells.map(p => p[1])), height: range(cells.map(p => p[0])),
    mask: part.reduce((mask, id) => mask | (1 << (id - 6)), 0), pattern: pattern(cells),
  };
}

function gravity(board, cleared) {
  for (let col = 0; col < 6; col++) {
    let write = 30 + col;
    for (let i = write; i >= 6; i -= 6) {
      if (cleared.has(i) || board[i] < 0) continue;
      board[write] = board[i];
      write -= 6;
    }
    for (; write >= 6; write -= 6) board[write] = -1;
  }
}

export function simulator({ board, physics, limits }) {
  const original = board.flat();
  const eligible = compile(physics.eligible, "bool", ["n", "wave"]);
  const clear = physics.clear.map(expr => compile(expr, "bool", ["component", "run"]));
  const again = compile(physics.fallAgain, "bool", ["cleared"]);
  const enter = compile(physics.enter, "bool", ["fromTop", "r"]);
  const exit = compile(physics.exit, "bool", ["top", "first"]);

  function settle(input) {
    const cells = input.slice(), groups = [];
    for (let wave = 0; ; wave++) {
      const kinds = new Int8Array(36).fill(-1);
      const active = new Set(), cleared = new Set();
      for (const i of ids) {
        const v = cells[i];
        if (v >= 0 && eligible({ n: Math.floor(v / 1000), wave })) {
          active.add(i);
          kinds[i] = v % 10;
        }
      }
      for (const part of components(kinds, active))
        for (const id of part)
          if (clear[kinds[id]]({ component: part.length, run: longestRun(id, kinds) })) cleared.add(id);
      // Only the actual matched cells merge, including intersections and adjacent lines.
      for (const part of components(kinds, cleared)) groups.push(event(part, kinds[part[0]], wave));
      if (!again({ cleared: cleared.size })) break;
      gravity(cells, cleared);
    }
    return groups;
  }

  function move(path) {
    if (!Array.isArray(path) || !path.length) throw new TypeError("Empty path");
    const cells = original.slice(), visit = [];
    let prev = -1;
    for (const [index, point] of path.entries()) {
      const [r, c] = Array.isArray(point) ? point : [point?.r, point?.c];
      if (![r, c].every(x => Number.isInteger(x) && x >= 0 && x < 6)) throw new RangeError("Bad coordinate");
      const id = r * 6 + c, cell = cells[id];
      const dr = Math.abs(r - row(prev)), dc = Math.abs(c - prev % 6);
      const step = {
        id, r, c, first: Number(!index), last: Number(index === path.length - 1),
        diagonal: Number(index > 0 && dr === 1 && dc === 1), adjacent: Number(!index || Math.max(dr, dc) === 1),
        empty: Number(cell < 0), x: Math.floor(Math.max(0, cell) / 10) % 10,
        start: Number(limits.starts.includes(id)), end: Number(limits.ends.includes(id)),
        top: Number(r === 0), fromTop: Number(index > 0 && prev < 6), originTop: visit[0]?.top ?? Number(r === 0),
      };
      visit.push(step);
      if (index > 0) {
        if (enter(step)) cells[id] = copyColor(cell, cells[prev]);
        else if (exit(step)) cells[prev] = copyColor(cells[prev], cell);
        else [cells[prev], cells[id]] = [cell, cells[prev]];
      }
      prev = id;
    }
    return { cells, visit };
  }
  return { move, settle };
}
