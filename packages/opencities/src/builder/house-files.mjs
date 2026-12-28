/** Make optional near files for this exact build. Group before cutting so even
 * the disconnected pieces on opposite sides of a square change together.
 * The caller includes the index and files in the square version. */
export function houseFiles(scene, groups) {
  const cells = new Map(), seen = new Set();
  let number = scene.buildings.length;
  for (const { first, count, houses } of groups) {
    if (!Number.isInteger(first) || first < scene.joinedFrom || !Number.isInteger(count) || count < 1 || !houses.length)
      throw new Error("Invalid group of houses");
    const [, , x, y] = scene.buildings[first];
    const key = Math.floor(x / 640) + "," + Math.floor(y / 640);
    if (!cells.has(key)) cells.set(key, { ids: [], rows: [] });
    const { ids, rows } = cells.get(key);
    for (let n = first; n < first + count; n++) {
      if (seen.has(n) || scene.buildings[n]?.[0] !== 0) throw new Error("Invalid block number");
      ids.push(n);
      seen.add(n);
    }
    for (const house of houses) rows.push([number++, 0, ...house]);
  }
  const index = [], files = new Map();
  for (const { ids, rows } of cells.values()) {
    files.set("houses/" + index.length + ".json", JSON.stringify(rows));
    index.push(ids);
  }
  return { index, files };
}
