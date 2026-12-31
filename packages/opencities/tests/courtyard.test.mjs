import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "three";
import { size, spread } from "../src/engine/courtyard.mjs";
import { streetscape } from "../src/engine/streetscape.ts";

test("courtyard filter preserves density and keeps channels independent", () => {
  const raw = new Uint8Array(size*size*4);
  for (let i=0;i<raw.length;i+=4) raw[i]=156;
  const center = 4*(size+1)*128;
  raw[center+1]=255;
  const out=spread(raw);
  assert.deepEqual([...out.slice(center,center+4)],[156,7,0,0]);
  assert.equal(out[center+1+6*4],0);
  assert.equal(out[center+1+4],out[center+1-4]);
  assert.equal(raw[center+1],255);
});

test("mask does not bleed across a row boundary", () => {
  const raw = new Uint8Array(size*size*4);
  raw[4*size-4]=255;
  assert.equal(spread(raw)[4*size],0);
});

test("verandas stay close to the selected side of the street and clean up all batches", () => {
  const scene = new Scene();
  const rows = [
    [0,0,0,1,5,7,0,15,-6,0,6,0,6,-12,-6,-12],
    [300,0,0,-1,4.2,6,300,-13,295,0,305,0,305,14,295,14],
  ];
  const layer = streetscape(rows, [], scene, (x,z) => .02*x-.04*z, {});
  for (const [x,,,e,h] of rows) {
    layer.follow(x,0,true);
    const [walls,tank,leaves] = scene.children;
    assert.ok(walls.count > 50 && tank.count >= 6 && leaves.count > 0);
    for (const mesh of [walls,tank,leaves]) {
      for (let i=0;i<mesh.count;i++) {
        const m=mesh.instanceMatrix.array.subarray(16*i,16*i+16);
        assert.ok(m.every(Number.isFinite));
        assert.ok(Math.abs(m[12]-x)<h+.21);
        // The first two cylinders are porch lights. One box returns the pipe to the tank.
        const onRoof = (mesh===tank && i>=2) || (mesh===walls && i===walls.count-1);
        assert.ok(onRoof ? m[14]*e>0 : m[14]*e<=0 && m[14]*e>=-5.9);
      }
    }
  }
  layer.follow(150,0,true);
  assert.ok(scene.children.every(mesh=>mesh.count===0));
  layer.follow(0,0,false);
  assert.ok(scene.children.every(mesh=>!mesh.visible));
  layer.dispose();
  assert.equal(scene.children.length,0);
});

test("mapped street pieces follow the camera and leave the scene on disposal", () => {
  const scene=new Scene();
  const layer=streetscape([], [["wall",0,0,2,0],["bench",360,0,361.6,0]],scene,()=>1,{});
  layer.follow(0,0,true);
  const mesh=scene.children[0];
  assert.equal(mesh.count,3);
  layer.follow(360,0,true);
  assert.equal(mesh.count,4);
  layer.follow(360,0,false);
  assert.equal(mesh.visible,false);
  layer.dispose();
  assert.equal(scene.children.length,0);
});
