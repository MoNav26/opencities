import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "three";
import { size, spread } from "../src/engine/courtyard.mjs";
import { facadeSeed, verandas } from "../src/engine/verandas.ts";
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

test("fronts vary on a regular street, repeat on return and fit the nearest 24 sites", () => {
  const scene = new Scene();
  const forms = new Set(), gates = new Set(), layouts = new Set();
  for(let i=0;i<72;i++) {
    const x = i*13, seed = facadeSeed(x,17);
    const row = [x,17,0,1,6.6,7,x,30,x-7,17,x+7,17,x+7,5,x-7,5];
    const single = verandas([row],scene,()=>0,{});
    single.follow(x,-17,true);
    const counts = scene.children.map(mesh=>mesh.count);
    const initial = scene.children[0].instanceMatrix.array.slice(0,16*counts[0]);
    assert.ok(initial.every(Number.isFinite));
    single.follow(x+110,-17,true);
    single.follow(x,-17,true);
    assert.deepEqual(scene.children[0].instanceMatrix.array.slice(0,initial.length),initial);
    single.dispose();
    const form = (seed>>>9)%6;
    forms.add(form);
    gates.add((seed>>>11)%4);
    layouts.add(counts.join(","));
    assert.equal(counts[3]>0,form===4);
    // Repeat one design to expose any silent batch truncation.
    const dense = verandas(Array(24).fill(row),scene,()=>0,{});
    dense.follow(x,-17,true);
    assert.deepEqual(scene.children.map(mesh=>mesh.count),counts.map(n=>n*24));
    dense.dispose();
  }
  assert.equal(forms.size,6);
  assert.equal(gates.size,4);
  assert.ok(layouts.size>12);
  assert.equal(scene.children.length,0);
});

test("driveway tiles follow the crossfall on either side of a road", () => {
  for(const direction of [-1,1]) {
    const scene = new Scene();
    const row = [0,0,0,direction,5,7,0,15,-6,0,6,0,6,-12,-6,-12];
    const ground = (x,z)=>.09*x-.03*z;
    const layer = verandas([row],scene,ground,{});
    layer.follow(0,0,true);
    const tiles = scene.children[0].instanceMatrix.array;
    for(let offset=0;offset<15*16;offset+=16){
      for(const x of [-.5,.5]) {
        const top = [0,1,2].map(i=>tiles[offset+12+i]+tiles[offset+i]*x+tiles[offset+4+i]*.5);
        const clearance = top[1]-ground(top[0],top[2]);
        assert.ok(clearance>0 && clearance<.1);
      }
    }
    layer.dispose();
  }
});

test("gates follow raised pavement even when it arrives after the first frame", () => {
  const scene = new Scene(), row = [0,0,0,1,5,7,0,15,-5,0,5,0,5,-12,-5,-12];
  const layer = verandas([row],scene,()=>0,{});
  const paving = {floor:(x,base,z)=>z<-5?base+.19+.12*x:base};
  const door = () => {
    const walls = scene.children[0];
    for(let i=0;i<walls.count;i++){
      const m=walls.instanceMatrix.array.subarray(i*16,i*16+16);
      if(Math.abs(Math.abs(m[0])-1.14)<.001 && Math.abs(m[5]-2.02)<.001)return m.slice();
    }
    assert.fail("missing pedestrian gate");
  };
  layer.follow(0,0,true);
  const earlier=door();
  layer.follow(0,0,true,paving);
  const m=door();
  assert.notEqual(earlier[13],m[13]);
  for(const x of [-.57,0,.57])assert.ok(m[13]-m[5]/2>paving.floor(m[12]+x,0,m[14]));
  layer.dispose();
});

test("nearby houses stay within screened depth and narrow fronts omit rooftop tanks", () => {
  for(const depth of [.66,1.25,2.55,4.4,5.9]) {
    const scene = new Scene(), row = [0,0,0,1,5,7,0,15,-5,0,5,0,5,-12,-5,-12,depth];
    const layer=streetscape([],[],scene,()=>0,{},[row]);
    layer.follow(0,0,true);
    assert.ok(scene.children[0].count>20);
    if(depth<4)assert.equal(scene.children[1].count,0);
    for(const mesh of scene.children){
      for(let i=0;i<mesh.count;i++){
        const m=mesh.instanceMatrix.array.subarray(i*16,i*16+16);
        assert.ok(m.every(Number.isFinite));
        assert.ok(-m[14]<=depth+.001);
      }
    }
    layer.dispose();
    assert.equal(scene.children.length,0);
  }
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
