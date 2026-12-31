import * as THREE from "three";
import { verandas, type Pavement } from "./verandas.ts";
import type { Ground } from "./hills.ts";
import { streetVerges, type VergeItem } from "./street-verges.ts";

// Metres east and north of the map centre. Only previously checked open-map
// lines and public benches belong here. These are decorative, never collisions.
export type StreetItem = ["wall" | "fence" | "bench", number, number, number, number];

export function streetscape(yards: number[][], items: StreetItem[], scene: THREE.Scene, ground: Ground, uniforms: THREE.ShaderMaterial["uniforms"], neighbors:number[][] = [], verge:number[][] = [], vergeItems:VergeItem[] = []) {
  const roadside = vergeItems.length ? streetVerges(vergeItems,scene,ground,uniforms) : null;
  const homes = yards.length || neighbors.length || verge.length ? verandas(yards, scene, ground, uniforms, neighbors, verge) : null;
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: `
      uniform vec3 uGround, uSun;
      varying vec3 shade;
      void main() {
        vec3 n = normalize(mat3(instanceMatrix)*normal);
        shade = instanceColor * uGround * (.70+.19*n.y+.31*max(dot(n,uSun),0.));
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
      }`, fragmentShader: `
      varying vec3 shade;
      void main() { gl_FragColor=vec4(shade,1.); }`
  });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 4096);
  // Compile the same instance attributes even when the opening view is empty.
  mesh.setColorAt(0, new THREE.Color());
  mesh.count = 0;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const transform = new THREE.Object3D(), tint = new THREE.Color();
  let lastX = Infinity, lastZ = Infinity;
  return {
    follow(x: number, z: number, display: boolean, paving?:Pavement) {
      homes?.follow(x, z, display, paving);
      roadside?.follow(x,z,display,paving);
      mesh.visible = display;
      if (!display || Math.hypot(x-lastX,z-lastZ)<24) return;
      lastX=x; lastZ=z;
      mesh.count=0;
      for (const [kind,a,b,c,d] of items) {
        const u=(a+c)/2, v=-(b+d)/2;
        if (Math.hypot(x-u,z-v)>155 || mesh.count>4088) continue;
        const span=Math.hypot(c-a,d-b), y=ground(u,v);
        transform.rotation.y=Math.atan2(d-b,c-a);
        function box(offset:number, h:number, w:number, height:number, depth:number, color:number, side=0) {
          transform.position.set(u,y+h,v);
          transform.translateX(offset).translateZ(side);
          transform.scale.set(w,height,depth);
          transform.updateMatrix();
          mesh.setMatrixAt(mesh.count,transform.matrix);
          mesh.setColorAt(mesh.count++,tint.setHex(color,THREE.LinearSRGBColorSpace));
        }
        if (kind==="bench") {
          box(0,.46,span,.09,.48,0x906143);
          box(0,.72,span,.33,.07,0x80583a,.2);
          for (const f of [-.53,.53]) box(f,.18,.09,.51,.38,0x373935);
        } else if (kind==="wall") {
          box(0,.72,span+.03,1.93,.20,0xc2b399);
          box(0,1.72,span+.04,.10,.26,0x968171);
          box(-span/2,.79,.27,2.06,.28,0xab957e);
        } else {
          box(-span/2,.77,.08,1.88,.08,0x494941);
          for (const h of [.4,1.03,1.62]) box(0,h,span,.06,.06,0x62645c);
        }
      }
      mesh.instanceMatrix.needsUpdate=true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
    },
    shade(renderer:THREE.WebGLRenderer){homes?.shade(renderer);},
    dispose() { roadside?.dispose(); homes?.dispose(); scene.remove(mesh); mesh.dispose(); mesh.geometry.dispose(); material.dispose(); }
  };
}
