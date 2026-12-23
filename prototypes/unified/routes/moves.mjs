// The cursor always carries the cell currently under it. Board values include
// the original marks, while START/END are fixed coordinates taken from the plan.
export const row = i => Math.floor(i / 6);
export const col = i => i % 6;
export const indices = Array.from({length: 36}, (_, i) => i);
export const point = i => ({r: row(i), c: col(i)});
export const pathOf = state => Array.from(state.path, ch => point(ch.charCodeAt(0)));
export const grid = flat => Array.from({length: 6}, (_, r) => flat.slice(6*r, 6*r + 6));
export const boardKey = cells => String.fromCharCode(...cells);
export const xMark = n => Math.floor(n / 10) % 10;
export const blocked = n => n < 0 || xMark(n) === 1;
export const copyType = (v, source) => v - v % 10 + source % 10;
export const isDiagonal = (a,b) => row(a) !== row(b) && col(a) !== col(b);
export const distance = (a,b,diagonal) => {
  const x = Math.abs(col(a)-col(b)), y = Math.abs(row(a)-row(b));
  return diagonal ? Math.max(x,y) : x+y;
};
export const touchesPath = expr => Array.isArray(expr) &&
  ((["count","sum"].includes(expr[0]) && expr[1] === "visit") || expr.some(touchesPath));

export function space(plan) {
  const {useRow0, starts, ends, maxSteps, percent} = plan.limits;
  const end = ends[0], cells = plan.board.flat();
  const {requirements, shields, finish, target} = plan.conditions;
  const history = [...requirements, ...shields, target, ...Object.entries(finish)
    .filter(([key]) => key.startsWith("extra")).map(([, expr]) => expr)].some(touchesPath);
  const neighbors = indices.map(i => indices.filter(j =>
    distance(i,j,percent > 0) === 1 && (j >= 6 || (useRow0 && i >= 6))));
  const roots = (starts.length ? starts : indices)
    .filter(i => starts.length <= 1 && ends.length <= 1 && (useRow0 || i >= 6) &&
      i !== end && !blocked(cells[i]) && xMark(cells[i]) !== 2)
    .map(i => ({ at: i, cells, path: String.fromCharCode(i), depth: 0, diag: 0, top: i < 6, stop: false }));

  function step(s, to) {
    const from = s.at, dest = s.cells[to];
    if (s.stop || s.depth >= maxSteps || blocked(dest) || (s.top && to < 6)) return null;
    const depth = s.depth + 1;
    const diag = s.diag + Number(isDiagonal(from, to));
    const stop = to < 6 || to === end || xMark(dest) === 2;
    if (diag * 100 > percent * (stop ? depth : maxSteps)) return null;
    if (end !== undefined && to !== end &&
        (stop || distance(to,end,percent > 0) > maxSteps - depth)) return null;
    const board = s.cells.slice();
    if (from < 6) board[to] = copyType(dest, board[from]);
    else if (to < 6) board[from] = copyType(board[from], dest);
    else [board[from], board[to]] = [dest, board[from]];
    return { at: to, cells: board, depth, diag, top: s.top, stop, path: s.path + String.fromCharCode(to) };
  }

  const releasable = s => s.depth > 0 && (end === undefined || s.at === end) &&
    100 * s.diag <= percent * s.depth;
  // A shorter prefix dominates only if every continuation remains equivalent.
  // Arbitrary visit predicates retain the whole trace. A percentage needs BOTH
  // depth and diagonal count. Zero-step roots cannot replace a valid release.
  function key(s) {
    if (history) return s.path;
    const phase = Number(s.top) + 2 * Number(s.stop) + 4 * Number(!s.depth);
    return boardKey(s.cells) + String.fromCharCode(s.at, phase,
      ...(percent > 0 && percent < 100 ? [s.depth, s.diag] : []));
  }
  return { roots, end, history, neighbors, step, key, releasable };
}
