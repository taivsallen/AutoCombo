const palette = ["#93e6ff", "#ff9985", "#9affac", "#fff49c", "#dcacff", "#ffacd2"];

// Draw only exposed edges. Marks in higher digits do not change the orb color.
export function clusterOutlines(board) {
  return board.map((row, r) => row.map((cell, c) => {
    const id = cell % 10;
    if (!r || cell < 0 || !palette[id]) return null;
    const same = (y, x) => y > 0 && board[y]?.[x] >= 0 && board[y][x] % 10 === id;
    const joined = [same(r-1,c), same(r,c+1), same(r+1,c), same(r,c-1)];
    if (!joined.some(Boolean)) return null;
    return {
      borderStyle: "solid",
      borderColor: palette[id],
      borderWidth: joined.map(side => side ? "0" : "3px").join(" "),
      borderRadius: joined.map((side,i) => side || joined[(i+3)%4] ? "0" : "12px").join(" "),
      backgroundColor: palette[id] + "24",
    };
  }));
}
