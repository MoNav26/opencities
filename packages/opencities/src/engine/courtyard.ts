import { porchUniforms } from "./porch-shadows.ts";
import * as THREE from "three";
import { accelerator, size, spread } from "./courtyard.mjs";
import type { Rows } from "./squares.ts";

export function courtyard() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", {willReadFrequently:true})!;
  const bytes = new Uint8Array(size*size*4);
  const map = new THREE.DataTexture(bytes,size,size);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const origin = new THREE.Vector2(1e6,1e6);
  let closed = false, busy = false, epoch = 0, version = -1, lastTrees: Int16Array | null = null;
  let cx = Infinity, cz = Infinity, timer: ReturnType<typeof setTimeout> | undefined;
  let gpu: Awaited<ReturnType<typeof accelerator>> = null;
  function step(x:number,z:number, rows:Rows[], trees:Int16Array | null, changes:number, wake:()=>void) {
    if (closed || busy || (changes === version && trees === lastTrees && Math.hypot(cx-x,cz-z)<38)) return;
    cx=x; cz=z; version=changes; lastTrees=trees;
    const token = ++epoch;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      busy=true;
      const left=Math.round(x)-128, top=Math.round(z)-128;
      ctx.fillStyle="#000"; ctx.fillRect(0,0,size,size);
      for (const part of rows) for (const b of part.b) {
        if (Math.abs(b[3]/2-x)>210 || Math.abs(-b[4]/2-z)>210) continue;
        ctx.fillStyle="rgb("+Math.min(255,60+b[2]*7)+",0,0)";
        ctx.beginPath();
        for(let j=3;j<b.length;j+=2) ctx.lineTo(Number(b[j])/2-left,-Number(b[j+1])/2-top);
        ctx.fill();
      }
      ctx.fillStyle="#00ee00";
      if (trees) for(let i=0;i<trees.length;i+=3) {
        const a=trees[i]/2-left,b=-trees[i+1]/2-top;
        if(a< -10 || b< -10 || a>266 || b>266) continue;
        ctx.beginPath();ctx.arc(a,b,Math.min(7,Math.max(1,Math.abs(trees[i+2])*.031)),0,Math.PI*2);ctx.fill();
      }
      const raw = new Uint8Array(ctx.getImageData(0,0,size,size).data.buffer);
      try {
        let output;
        try { output = await gpu?.run(raw); }
        catch { gpu?.dispose(); gpu=null; }
        if (!closed && epoch===token) {
          bytes.set(output ?? spread(raw));
          origin.set(left,top);map.needsUpdate=true;
        }
      } finally { busy=false; if(!closed) wake(); }
    },120);
  }
  let request = 0;
  return {step, uniforms:{...porchUniforms(),uCourtyard:{value:map},uCorner:{value:origin}},
    async accelerate(enable:boolean) {
      const id=++request;
      gpu?.dispose();gpu=null;
      if (enable) {
        const next = await accelerator().catch(()=>null);
        if(closed || id!==request) { next?.dispose();return false; }
        gpu=next;
      }
      version=-1;
      return !!gpu;
    },
    dispose(){ closed=true;clearTimeout(timer);gpu?.dispose();map.dispose(); }
  };
}
