// One metre texels. Red marks built mass and green marks canopy.
// Filter once after the camera settles, outside the drawing loop.
export const size = 256;
export function spread(input) {
  const pass = new Uint8Array(input.length), out = new Uint8Array(input.length);
  for (const axis of [1, size]) {
    const src = axis === 1 ? input : pass, dst = axis === 1 ? pass : out;
    for (let i = 0; i < size * size; i++) {
      const k = axis === 1 ? i % size : i >> 8;
      let red = 0, green = 0;
      for (let j = Math.max(-5, -k); j <= Math.min(5, 255-k); j++) {
        const a = 4 * (i + j * axis), weight = 6 - Math.abs(j);
        red += src[a] * weight; green += src[a + 1] * weight;
      }
      dst[i*4] = red / 36; dst[i*4+1] = green / 36;
    }
  }
  return out;
}

// A staging buffer is read only when the neighbourhood changes. No canvas or
// frame copies pass between WebGPU and the OpenCities WebGL renderer.
export async function accelerator() {
  const gpu = globalThis.navigator?.gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  try {
    const bytes = size * size * 4;
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
    const a = device.createBuffer({size:bytes,usage:storage}), b = device.createBuffer({size:bytes,usage:storage});
    const result = device.createBuffer({size:bytes,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const passes = await Promise.all([1,256].map(async axis => {
      const code = `
        @group(0) @binding(0) var<storage,read> src:array<u32>;
        @group(0) @binding(1) var<storage,read_write> dst:array<u32>;
        @compute @workgroup_size(8,8)
        fn main(@builtin(global_invocation_id) id:vec3u) {
          let i = i32(id.x + id.y * 256u);
          let k = i32(id.${axis === 1 ? 'x' : 'y'});
          var sum = vec2u(0u);
          for(var j = max(-5,-k); j <= min(5,255-k); j++) {
            let v = src[i + j * ${axis}];
            sum += vec2u(v & 255u, (v >> 8u) & 255u) * u32(6-abs(j));
          }
          dst[i] = (sum.x / 36u) | ((sum.y / 36u) << 8u);
        }`;
      const pipeline = await device.createComputePipelineAsync({layout:"auto",compute:{module:device.createShaderModule({code}),entryPoint:"main"}});
      const buffers = axis === 1 ? [a,b] : [b,a];
      const group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
      return {pipeline,group};
    }));
    let lost = false;
    device.lost.then(()=>{lost=true});
    return { dispose:()=>device.destroy(), async run(input) {
      if (lost) throw Error("Device lost");
      device.queue.writeBuffer(a,0,input);
      const encoder = device.createCommandEncoder();
      for (const {pipeline,group} of passes) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline); pass.setBindGroup(0,group); pass.dispatchWorkgroups(32,32); pass.end();
      }
      encoder.copyBufferToBuffer(a,0,result,0,bytes);
      device.queue.submit([encoder.finish()]);
      await result.mapAsync(GPUMapMode.READ);
      try { return new Uint8Array(result.getMappedRange()).slice(); } finally { result.unmap(); }
    }};
  } catch (error) { device.destroy(); throw error; }
}
