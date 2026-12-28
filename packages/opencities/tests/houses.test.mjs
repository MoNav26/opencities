import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { houseFiles } from "../src/builder/house-files.mjs";
import { houseLayer } from "../src/engine/houses.ts";

const ring = (x) => [x, 0, x + 12, 0, x + 12, 10, x, 10];
const scene = { joinedFrom: 1, buildings: [["w99", 26, ...ring(100)], [0, 14, ...ring(620)], [0, 14, ...ring(650)]] };
const group = { first: 1, count: 2, houses: [[9, ...ring(620)], [13, ...ring(634)], [17, ...ring(650)]] };
const { index, files } = houseFiles(scene, [group]);
const detail = JSON.parse(files.get("houses/0.json"));

function pilot(load) {
  const here = [], live = new Set();
  let blocked = false, changes = 0;
  const controller = houseLayer(index, scene.joinedFrom, {
    load, wake() {}, safe: () => !blocked, change() { changes++; },
    draw(rows) {
      live.add(rows);
      return { bytes: 128, dispose() { assert.ok(live.delete(rows)); } };
    },
  });
  const first = controller.divide({ b: [[0, ...scene.buildings[0]], [1, ...scene.buildings[1]]], t: [], p: [] }, here);
  assert.deepEqual(first.rest.b, [[0, ...scene.buildings[0]]]);
  first.steps.forEach((step) => step());
  const finish = () => controller.divide({ b: [], t: [[16, 0, 2, 2, 0, 0, "", "", 100002, 0, ...ring(650)]], p: [] }, here).steps.forEach((step) => step());
  return { live, here, finish, controller, changes: () => changes, block(value) { blocked = value; },
    async at(distance) { controller.step(320, 0, distance); await tick(); controller.step(320, 0, distance); } };
}

test("source files never replace a named building or claim the same block twice", () => {
  assert.throws(() => houseFiles(scene, [{ ...group, first: 0 }]));
  assert.throws(() => houseFiles(scene, [group, group]));
  assert.deepEqual(index, [[1, 2]]);
  assert.deepEqual(detail.map((r) => r.slice(2)), group.houses);
});

test("wait for both squares, swap walls and roofs together, hold near a visitor and release on departure", async () => {
  let calls = 0;
  const p = pilot(async () => { calls++; return detail; });
  await p.at(100);
  assert.equal(calls, 0);
  p.finish();
  assert.equal(p.live.size, 2);
  p.block(true);
  await p.at(100);
  assert.equal(p.changes(), 0);
  p.block(false);
  await p.at(110);
  assert.deepEqual(p.here, [{ b: detail, p: [], t: [] }]);
  assert.equal(p.live.size, 1);
  await p.at(340);
  assert.equal(p.changes(), 1);
  p.block(true);
  await p.at(700);
  assert.deepEqual(p.here[0].b, detail);
  p.block(false);
  await p.at(700);
  assert.equal(p.here[0].b.length, 1);
  assert.equal(p.here[0].t.length, 1);
  await p.at(100);
  assert.equal(calls, 2);
  assert.equal(p.changes(), 3);
  p.controller.dispose();
  assert.equal(p.live.size, 0);
});

test("a late download cannot replace roofs after leaving or closing", async () => {
  let resolve, signal;
  const p = pilot((_, controller) => new Promise((done) => { signal = controller; resolve = done; }));
  p.finish();
  await p.at(50);
  await p.at(800);
  assert.ok(signal.aborted);
  resolve(detail);
  await p.at(800);
  assert.equal(p.changes(), 0);
  await p.at(50);
  p.controller.dispose();
  resolve(detail);
  await tick();
  assert.equal(p.live.size, 0);
});

test("corrupt or failed downloads leave all the original pieces in place", async () => {
  for (const load of [async () => [], async () => [[4, "w2", 10, ...ring(620)]], async () => { throw Error("offline"); }]) {
    const p = pilot(load);
    p.finish();
    await p.at(100);
    assert.equal(p.live.size, 2);
    assert.equal(p.changes(), 0);
    p.controller.dispose();
  }
});
