import * as THREE from "three";
import type { Ground } from "./hills.ts";

// Metres east and north of the map centre. Only previously checked open-map
// lines and public benches belong here. These are decorative, never collisions.
export type StreetItem = ["wall" | "fence" | "bench", number, number, number, number];

export function streetscape(yards: number[][], items: StreetItem[], scene: THREE.Scene, ground: Ground, uniforms: THREE.ShaderMaterial["uniforms"]) {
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
    follow(x: number, z: number, display: boolean) {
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
      // Only pre-screened, unoccupied approaches. Axes are along the
      // frontage and out toward the road. A clear bay runs under the balcony.
      for (const [a,b,n,e,h,top,,, ...ring] of yards) {
        if (Math.hypot(x-a,z+b)>80 || mesh.count>3940) continue;
        const angle=Math.atan2(n,-e), floor=ground(a,-b);
        let roof=0;
        for(let j=0;j<8;j+=2) roof+=ground(ring[j],-ring[j+1])/4;
        roof+=top-.65-floor;
        const slab=Math.max(2.92,Math.min(3.55,roof/2));
        const stone=a%2>0?0xad987d:0xccbfaa, ivory=0xeee4d0, steel=0x33373b, wood=0x774931;
        function part(u:number,v:number,y:number,w:number,d:number,t:number,color:number,turn=0) {
          transform.rotation.y=angle;
          transform.position.set(a,floor+y,-b);
          transform.translateX(u).translateZ(v);
          transform.rotation.y+=turn;
          transform.scale.set(w,t,d);
          transform.updateMatrix();
          mesh.setMatrixAt(mesh.count,transform.matrix);
          mesh.setColorAt(mesh.count++,tint.setHex(color,THREE.LinearSRGBColorSpace));
        }
        const garage=1.98-h;
        part(garage,2.84,-.12,4,5.68,.38,0x938982);
        part(garage,2.27,slab,4.28,4.62,.31,ivory);
        part(garage,2.26,slab-.18,3.88,4.48,.07,wood);
        part(garage,.07,1.4,3.62,.13,2.7,0x443633);
        for(let j=0;j<16;j++)part(garage,.15,.21+j*.15,3.43,.04,.126,wood);
        for(const s of [-1,1]){
          part(garage+s*1.85,3.99,slab/2,.35,.46,slab,stone);
          part(garage+s*1.85,3.99,.38,.45,.56,.79,steel);
          part(garage+s*2,2.25,slab+.61,.1,4.45,.96,stone);
          part(s*(h-.24),2.76,.63,.18,5.54,2,stone);
        }
        for(let j=0;j<20;j++)part(garage-1.91+j*.20,4.42,slab+.64,.045,.06,.96,steel);
        for(const y of [.23,1.11])part(garage,4.42,slab+y,4.14,.1,.084,steel);
        part(garage,1.02,roof+.02,4.28,2.1,.22,ivory);
        // Front boundary interrupted for the car and pedestrian entrances.
        const width=2*h-5.56;
        part(1.55,5.48,.65,width,.22,2.25,stone);
        part(1.55,5.48,1.82,width+.08,.32,.12,ivory);
        for(const u of [-h+.22,3.95-h,h-1.68,h-.22]){
          part(u,5.48,.88,.34,.39,2.39,ivory);
          part(u,5.48,2.11,.4,.46,.13,steel);
        }
        for(let j=0;j<12;j++) part(h-.95,5.48,.16+j*.15,1.14,.12,.125,wood);
        for(let j=0;j<8;j++)part(1.55,5.61,.36+j*.16,width*.56,.055,.119,wood);
        // Faceted cylinder with a ribbed shell and raised lid.
        for(let j=0;j<16;j++){
          const r=j*Math.PI/8;
          for(const [y,radius,thick] of [[.73,.59,1.46],[.18,.62,.07],[1.27,.62,.07],[1.46,.35,.11]])
            part(radius*Math.sin(r),-1.3+radius*Math.cos(r),roof+y,.25,.12,thick,0x343e44,r);
        }
        part(0,-1.3,roof+1.41,.93,.93,.08,0x343e44);
      }
      mesh.instanceMatrix.needsUpdate=true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
    },
    dispose() { scene.remove(mesh); mesh.dispose(); mesh.geometry.dispose(); material.dispose(); }
  };
}
