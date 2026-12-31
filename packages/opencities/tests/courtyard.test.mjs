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
