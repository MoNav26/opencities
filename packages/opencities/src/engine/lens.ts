import * as THREE from "three";

// One bounded, reusable target. Opposite depth taps cancel on a sloping street.
export function makeLens() {
  const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
  depthTexture.format = THREE.DepthStencilFormat;
  const target = new THREE.WebGLRenderTarget(1, 1, { depthTexture, stencilBuffer: true, samples: 2 });
  const size = new THREE.Vector2(), clip = new THREE.Vector2();
  const uniforms = {
    colorMap: { value: target.texture }, zMap: { value: depthTexture },
    size: { value: size }, clip: { value: clip }, focus: { value: 0 },
    miniature: { value: false }, pixels: { value: 0 }
  };
  const material = new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 st;
      void main(){ st = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      varying vec2 st;
      uniform sampler2D colorMap, zMap;
      uniform vec2 size, clip;
      uniform float focus, pixels;
      uniform bool miniature;
      float metres(vec2 p) {
        float z = texture2D(zMap, p).r;
        return clip.x * clip.y / (clip.y - z * (clip.y - clip.x));
      }
      float slope(float dz, float r) {
        return dz * inversesqrt(dz*dz + r*r) * (1. - smoothstep(2., 5., abs(dz)));
      }
      float crease(vec2 d, float z, float r) {
        vec2 offset = d * clamp(r*pixels/z, 1., 18.) / size;
        return max(0., slope(z-metres(st+offset),r) + slope(z-metres(st-offset),r) - .08);
      }
      void main(){
        float z = metres(st);
        vec3 c = texture2D(colorMap, st).rgb;
        float shade = crease(vec2(1,0),z,.65) + crease(vec2(0,1),z,.65)
                    + crease(vec2(.707,.707),z,1.45) + crease(vec2(.707,-.707),z,1.45);
        float blur = 0.;
        if (miniature) {
          // The orbit target may float far above a street. Focus on what the centre pixel sees.
          float subject = metres(vec2(.5));
          if (subject > clip.y*.95) subject = focus;
          blur = smoothstep(.10,.63,abs(z-subject)/subject);
        }
        if (blur > .01) {
          vec2 d = vec2(1.,0.);
          for(int i=0;i<12;i++) {
            d = mat2(-.737,.675,-.675,-.737)*d;
            c += texture2D(colorMap,st+d*sqrt(float(i)+1.)*blur*size.y*.002/size).rgb;
          }
          c /= 13.;
        }
        c *= 1. - min(.38,shade*.109)*(1.-blur)*(1.-smoothstep(360.,650.,z));
        if (miniature) c *= vec3(1.055,1.028,.995) * (1.-.34*dot(st-.5,st-.5));
        gl_FragColor = vec4(c,1.);
      }`
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const screen = new THREE.Camera();
  return {
    draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, focus: number, miniature: boolean) {
      renderer.getDrawingBufferSize(size);
      if (!size.x || !size.y) return;
      size.multiplyScalar(Math.min(1, Math.sqrt(2073600 / (size.x * size.y)))).ceil();
      target.setSize(size.x, size.y);
      clip.set(camera.near, camera.far);
      uniforms.pixels.value = camera.projectionMatrix.elements[5] * size.y / 2;
      uniforms.focus.value = Math.max(1, focus);
      uniforms.miniature.value = miniature;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      try { renderer.render(scene, camera); }
      finally { renderer.setRenderTarget(previous); }
      renderer.render(quad, screen);
    },
    dispose() { quad.geometry.dispose(); material.dispose(); target.dispose(); }
  };
}
