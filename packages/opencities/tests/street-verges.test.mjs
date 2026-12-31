import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {streetVerges} from '../src/engine/street-verges.ts';
import {verandas} from '../src/engine/verandas.ts';
import {porchUniforms} from '../src/engine/porch-shadows.ts';
const uniforms=()=>({...porchUniforms(),uGround:{value:new THREE.Color(0xffffff)},uNight:{value:1},uSun:{value:new THREE.Vector3(1,1,1).normalize()}});
test('screened roadside items render only nearby, light the closest lamps, and dispose',()=>{
 const scene=new THREE.Scene(),u=uniforms();
 const rows=[[8,0,1,0,1],[12,3,0,1,0],[38,5,0,1,1],[300,0,1,0,1]];
 const verge=streetVerges(rows,scene,()=>2,u);
 verge.follow(0,0,true);
 assert.equal(scene.children.length,4);
 assert.equal(u.uStreetCount.value,2);
 assert.ok(Math.abs(u.uStreetLamps.value[0].x-7.2)<.001);
 assert.ok(Math.abs(u.uStreetLamps.value[0].y-7.91)<.001);
 for(const mesh of scene.children){assert.ok(mesh.count>0); assert.ok(mesh.count<=mesh.instanceMatrix.count); assert.ok(mesh.instanceMatrix.array.slice(0,mesh.count*16).every(Number.isFinite));}
 verge.follow(0,0,false); assert.equal(u.uStreetCount.value,0);assert.ok(scene.children.every(m=>!m.visible));
 verge.follow(300,0,true);assert.equal(u.uStreetCount.value,1);
 verge.follow(300,0,true,{floor(x,base,z){return base+.25}});assert.ok(Math.abs(u.uStreetLamps.value[0].y-8.16)<.001);
 verge.dispose();assert.equal(scene.children.length,0);assert.equal(u.uStreetCount.value,0);
});
test('verge layer is optional and bounded even with dense rows',()=>{
 const u=uniforms(),scene=new THREE.Scene();
 const rows=Array.from({length:1000},(_,i)=>[i%20,Math.floor(i/20),1,0,1]);
 const verge=streetVerges(rows,scene,()=>0,u);verge.follow(0,0,true);
 assert.equal(u.uStreetCount.value,8);
 for(const m of scene.children)assert.ok(m.count<=m.instanceMatrix.count);
 verge.dispose();
});
test('new multi-corner compact frontage is rendered and follows the camera',()=>{
 const scene=new THREE.Scene();
 const row=[0,0,1,0,3,7,13,0,-4,-3,0,-3,0,3,-4,3,1.25,-5,1,-5,-1];
 const h=verandas([],scene,()=>0,{},[],[row]);h.follow(0,0,true);
 assert.ok(scene.children.some(m=>m.count>0));
 for(const m of scene.children)assert.ok(m.instanceMatrix.array.slice(0,m.count*16).every(Number.isFinite));
 h.follow(300,300,true);assert.ok(scene.children.every(m=>m.count===0));h.dispose();assert.equal(scene.children.length,0);
});
