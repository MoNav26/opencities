import * as THREE from "three";
import type { Ground } from "./hills.ts";

// Local viewing study. These are interpretations of anonymous footprints,
// never a building record or a collision surface. All dimensions are metres.
const Render = 0, Brick = 1, Stone = 2, Wood = 3, Iron = 4, Tile = 5, Light = 6, Leaf = 7, Screen = 8;
const ivory = 0xede7da, basalt = 0x494740, iron = 0x303639, clay = 0xa55b42;

function finishes(uniforms: THREE.ShaderMaterial["uniforms"]) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 finish;
      varying vec3 tint, surface, world, face, local;
      void main() {
        mat3 orient = mat3(instanceMatrix);
        vec3 size = vec3(length(orient[0]),length(orient[1]),length(orient[2]));
        surface = finish;
        tint = instanceColor;
        world = (instanceMatrix * vec4(position,1.)).xyz;
        local = position * size;
        face = normalize(orient * (normal / (size*size)));
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uGround, uSun;
      uniform float uNight;
      varying vec3 tint, surface, world, face, local;
      float hash(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031,.103,.0973));
        q += dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float grain(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main() {
        vec3 n = normalize(face), color = tint;
        vec2 p = abs(n.y) > .65 ? local.xz : vec2(local.x+local.z,local.y);
        float kind = surface.x, lit = max(dot(n,uSun),0.);
        float px = max(length(dFdx(p)),length(dFdy(p)));
        float crisp = 1.-smoothstep(.016,.055,px);
        float speck = (grain(p*63.)-.5)*crisp;
        if (kind < 2.5 || kind > 7.5 || abs(kind-5.) < .1) {
          color *= 1.+.12*speck+.065*(grain(p*4.)-.5);
          if (kind > .5) {
            bool brick = kind < 1.5 || kind > 7.5;
            vec2 block = brick ? vec2(.235,.085) : kind < 2.5 ? vec2(.60,.235) : vec2(.38,.38);
            vec2 q = p / block;
            if (kind < 2.5 || kind > 7.5) q.x += mod(floor(q.y),2.)*.5;
            vec2 uv = abs(fract(q)-.5);
            vec2 gap = (.5-uv)*block;
            float joint = 1.-smoothstep(.001,.006+px,min(gap.x,gap.y));
            color *= 1.+(hash(floor(q))-.5)*(brick?.32:.17);
            color = mix(color,brick?vec3(.69,.60,.52):color*.58,joint*crisp*.85);
            if (kind > 7.5 && uv.x < .225 && uv.y < .237) discard;
          }
        } else if (kind < 3.5) {
          float phase = grain(p*vec2(.82,5.))*4.;
          color *= 1.+.13*sin(phase+p.y*148.)*crisp+.23*(grain(p*vec2(1.5,38.))-.5);
        } else if (kind < 4.5) {
          color += .11*pow(max(0.,dot(normalize(cameraPosition-world),reflect(-uSun,n))),18.);
        } else if (kind > 6.5) {
          color *= .93+.35*local.y+.28*grain(p*13.);
        }
        // Recess depth and contact at the base are local to each part.
        float occlusion = mix(.62,1.,smoothstep(-.12,.82,world.y-surface.z));
        vec3 c = color * uGround * (.68+.16*n.y+.42*lit) * surface.y * occlusion;
        if (abs(kind-6.)<.1) c += uNight*vec3(.99,.76,.38);
        gl_FragColor = vec4(c,1.);
      }`
  });
}

export function verandas(rows: number[][], scene: THREE.Scene, ground: Ground, uniforms: THREE.ShaderMaterial["uniforms"]) {
  const shader = finishes(uniforms);
  const batch = (shape: THREE.BufferGeometry, capacity: number) => {
    const mesh = new THREE.InstancedMesh(shape, shader, capacity);
    const finish = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    shape.setAttribute("finish", finish);
    mesh.setColorAt(0, new THREE.Color());
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    return { mesh, finish, capacity };
  };
  const boxes = batch(new THREE.BoxGeometry(),4096);
  const rounds = batch(new THREE.CylinderGeometry(.5,.5,1,24),320);
  const leaves = batch(new THREE.SphereGeometry(.5,6,4),1536);
  const batches = [boxes,rounds,leaves];
  const frame = new THREE.Object3D(), tint = new THREE.Color();

  function house([a,b,n,e,h,top,,, ...ring]: number[]) {
    const angle = Math.atan2(n,-e);
    const level = (u:number,v:number) => ground(a-e*u+n*v,-b-n*u-e*v);
    const floor = level(0,0);
    const roof = ring.reduce((sum,x,i) => i%2 ? sum : sum+ground(x,-ring[i+1])/4, 0) + top-.65-floor;
    const slab = THREE.MathUtils.clamp(roof/2,2.82,3.65);
    const seed = Math.abs(Math.round(a*4)*13+Math.round(b*4)*7);
    const compact = h<5, screen = compact || seed%3===1, timber = !compact && seed%3===2;
    const rock = screen ? clay : timber ? 0x82796f : 0xb3a08a;
    const finish = screen ? Brick : Stone;
    const wood = [0x844c32,0x68422f,0x96603f,0x784327][seed%4];
    const side = seed%5===1 ? -1 : 1;

    // Width axis points along the street. Positive depth points outward.
    function part(x:number,z:number,y:number,w:number,d:number,t:number,color:number,kind=Render,shade=1,group=boxes,lean=0,spin=0) {
      if (group.mesh.count>=group.capacity) return;
      frame.rotation.set(0,angle,0);
      frame.position.set(a,floor+y,-b);
      frame.translateX(x*side).translateZ(z);
      frame.rotateY(spin);
      frame.rotateZ(lean);
      frame.scale.set(w,t,d);
      frame.updateMatrix();
      const i=group.mesh.count++;
      group.mesh.setMatrixAt(i,frame.matrix);
      group.mesh.setColorAt(i,tint.setHex(color,THREE.LinearSRGBColorSpace));
      group.finish.setXYZ(i,kind,shade,floor);
    }
    const pier = 2.12-h;
    const edge = level(0,5.5)-floor;
    const far = Math.max(edge,0);
    const low = Math.min(edge,0)-.5;
    const lip = slab+.16;
    const roofLine = Math.max(roof+.44,lip+2.25);
    // The recessed drive, soffit and back door are within the screened forecourt.
    const drive = (v:number)=>level(pier*side,v)-floor+.048;
    for (let i=0;i<15;i++) {
      const z=.19+.38*i,y=drive(z);
      part(pier,z,y-.19,3.85,.382,.38,0xafaa9f,Tile,.58+.42*i/14);
    }
    part(pier,.09,slab/2,3.8,.18,slab,basalt,Iron,.46);
    for(let i=0;i<16;i++) part(pier,.193,(i+.5)*slab/16,3.44,.048,slab/16-.018,wood,Wood,.58);
    part(pier,2.28,slab,4.16,4.59,.31,ivory);
    part(pier,2.26,slab-.19,3.82,4.36,.085,wood,Wood,.68);
    part(pier,4.59,slab-.1,4.19,.065,.072,basalt,Iron);
    for(const s of [-1,1]){
      const u=pier+s*1.8;
      part(u,4.02,(low+slab)/2,.37,.55,slab-low,rock,finish);
      part(u,4.02,.19,.425,.60,.68,basalt,Stone);
      part(u,3.84,slab-.36,.43,.85,.44,ivory);
      part(pier+s*1.08,3.88,slab-.24,.18,.18,.047,0xffebc4,Light,1,rounds);
      part(pier+s*1.96,2.24,lip+.45,.13,4.44,.9,ivory);
      part(pier+s*1.96,2.24,lip+.92,.18,4.48,.07,basalt,Iron);
      part(s*(h-.15),2.72,(1.6+far+low)/2,.16,5.43,1.6+far-low,ivory);
    }
    // Roof shade and balcony. The lattice has real openings in its brick courses.
    const depth = screen ? 4.55 : timber ? 3.5 : 2.65;
    part(pier,depth/2,roofLine,4.19,depth,.24,ivory);
    part(pier,depth/2,roofLine-.15,3.91,depth-.13,.08,wood,Wood,.7);
    if (screen) {
      part(pier-1.36,4.24,(lip+roofLine)/2,1.28,.17,roofLine-lip,clay,Screen);
      part(pier+1.86,4.24,(lip+roofLine)/2,.27,.36,roofLine-lip,ivory);
    } else {
      part(pier-1.83,depth-.32,(lip+roofLine)/2,.36,.65,roofLine-lip,rock,finish);
      for(let i=0;i<5;i++) part(pier-1.55+i*.14,depth-.06,(lip+roofLine)/2,.075,.16,roofLine-lip,wood,Wood);
    }
    for(const y of [.1,1.03])part(pier,4.43,lip+y,4.05,.093,.075,iron,Iron);
    if (timber) {
      for(let i=0;i<6;i++)part(pier,4.43,lip+.18+i*.14,3.85,.062,.097,wood,Wood);
    } else {
      for(let i=0;i<23;i++)part(pier-1.91+i*.173,4.43,lip+.56,.036,.045,.91,iron,Iron);
    }

    // Front boundary, pedestrian gate and a sheltered entrance.
    const width=2*h-5.91, center=1.29, front=edge+1.71, door=h-.97;
    part(center,5.4,(front+low)/2,width,.24,front-low,rock,finish);
    part(center,5.4,front+.047,width+.14,.34,.105,ivory);
    part(center,5.53,edge+.14,width,.065,.34,basalt,Stone);
    const gateBase=level(door*side,5.44)-floor;
    for(const u of [-h+.24,4.06-h,h-1.71,h-.24]){
      const bottom=level(u*side,5.42)-floor-.35;
      const high=far+2.14;
      part(u,5.43,(bottom+high)/2,.36,.42,high-bottom,ivory);
      part(u,5.43,high+.05,.42,.485,.11,basalt,Stone);
      part(u,5.655,high-.47,.14,.08,.35,iron,Iron);
      part(u,5.704,high-.47,.102,.025,.205,0xffdfa3,Light);
    }
    part(door,5.365,gateBase+1.03,1.14,.13,1.99,iron,Iron);
    for(let j=0;j<13;j++)part(door,5.45,gateBase+.15+j*.145,1.04,.08,.126,wood,Wood);
    part(door-.38,5.54,gateBase+1.04,.04,.068,.53,0xb09462,Iron);
    part(door,5.32,far+2.26,1.98,.93,.15,ivory);
    part(door,5.32,far+2.155,1.33,.84,.06,wood,Wood);
    if (timber || screen) {
      part(pier,5.34,edge+1.01,3.42,.12,1.9,iron,Iron);
      for(const s of [-1,1]){
        for(let i=0;i<12;i++)part(pier+s*.85,5.44,edge+.16+i*.151,1.54,.06,.132,wood,Wood);
        part(pier+s*.115,5.51,edge+1.04,.04,.105,.52,0xb09462,Iron);
      }
      part(pier,5.4,edge+1.98,3.41,.21,.058,basalt,Iron);
    } else {
      // Roll the gate back to leave the covered bay visible.
      part(pier-1.39,5.43,edge+.93,.56,.14,1.86,iron,Iron);
      for(let i=0;i<12;i++)part(pier-1.39,5.515,edge+.11+i*.146,.48,.05,.12,wood,Wood);
    }
    // Low planting trough within the verified clear strip.
    const planter=width*.68;
    part(center,5.69,edge+.195,planter,.36,.47,0x6b6056,Stone);
    part(center,5.69,edge+.43,planter-.09,.31,.032,0x3d3622);
    for(let j=0;j<4;j++){
      const u=center+planter*((j+.5)/4-.5);
      for(let i=0;i<7;i++) {
        const phase=i*2.4+j, height=.31+.23*Math.sin(phase+seed)**2;
        part(u+.115*Math.cos(phase),5.68+.056*Math.sin(phase),edge+.44+height*.3,
          .126,.059,height,[0x506332,0x829049,0x5c7433][(i+j)%3],Leaf,1,leaves,.23+i*.16,phase);
      }
    }
    // Moulded tank on the deck, with sealed lid, ring ribs and supply pipe.
    const tank=seed%3===0?0x343f46:0x495661;
    part(0,-1.3,roof+.73,1.27,1.27,1.46,tank,Iron,1,rounds);
    for(const y of [.13,.4,1.1,1.36])part(0,-1.3,roof+y,1.32,1.32,.063,tank,Iron,1,rounds);
    part(0,-1.3,roof+1.49,.73,.73,.095,0x262e32,Iron,1,rounds);
    part(.72,-1.3,roof+.76,.058,.058,1.57,0x939891,Iron,1,rounds);
    part(.61,-1.3,roof+1.52,.27,.06,.064,0x939891,Iron);
  }

  let lastX=Infinity,lastZ=Infinity;
  return {
    follow(x:number,z:number,display:boolean) {
      for(const {mesh} of batches) mesh.visible=display;
      if(!display || Math.hypot(x-lastX,z-lastZ)<12) return;
      lastX=x;lastZ=z;
      for(const {mesh} of batches) mesh.count=0;
      const distance = ([a,b]:number[]) => Math.hypot(x-a,z+b);
      const closest = rows.filter(r=>distance(r)<88).sort((a,b)=>distance(a)-distance(b));
      for(const row of closest.slice(0,24)) house(row);
      for(const {mesh,finish} of batches) {
        mesh.instanceMatrix.needsUpdate=true;
        mesh.instanceColor!.needsUpdate=true;
        finish.needsUpdate=true;
      }
    },
    dispose(){
      for(const {mesh} of batches) { scene.remove(mesh); mesh.dispose(); mesh.geometry.dispose(); }
      shader.dispose();
    }
  };
}
