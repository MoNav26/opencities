import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "three";
import { streetsOf } from "../src/engine/explore/streets.ts";
import { lookOf } from "../src/engine/styles.ts";

test("local terraces leave the source palette and other cities alone", () => {
  const look = { tiles: ["#987665"], glass: .42 };
  for (const style of ["islamabad", "rawalpindi"]) {
    assert.equal(lookOf({ look, style }).tiles, undefined);
    assert.equal(lookOf({ look, style }).glass, .42);
  }
  assert.equal(lookOf({ look, style: "other" }), look);
  assert.equal(look.tiles.length, 1);
});

test("lane counts follow road identities and missing facts stay blank", () => {
  const scene = new Scene();
  const streets = streetsOf(scene, [[10,-140,0,140,0],[8,0,0,0,120]], [], () => 0, { defines: { LOCAL_PAVING: 1 }, uniforms: {} });
  streets.lanes((i) => i === 0 ? 2 : undefined);
  streets.follow(0, 0, []);
  const road = scene.children.find((mesh) => mesh.material.defines.LOCAL_LANES);
  const lanes = road.geometry.getAttribute("aLanes");
  assert.equal(lanes.count, road.geometry.getAttribute("position").count);
  assert.deepEqual(new Set(lanes.array), new Set([0, 2]));
  const texture = road.material.uniforms.uAggregate.value;
  assert.equal(texture.generateMipmaps, true);
  assert.equal(texture.image.data.byteLength, 65536);
  let disposed = false;
  texture.addEventListener("dispose", () => { disposed = true; });
  streets.dispose();
  assert.ok(disposed);
  assert.equal(scene.children.length, 0);
});
