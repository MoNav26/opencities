import { porchLighting } from "./porch-shadows.ts";
import { mirror } from "./mirror.ts";
import { PHOTO_ATLAS_GRID, PHOTO_PAD, PHOTO_SIZE } from "./scenery-format.mjs";
import { dome, horizon } from "./sky.ts";

/** Late afternoon light, shared by every city. */
export const LIGHT = { sky: "#4a80b4", mid: "#9dbfd6", horizon: "#ecdcc6", storm: "#a3abb4", water: "#3d6278", sand: "#e0d3b5" };
/** Where the sun is: east, up, south. Shadows on the ground use the same direction. */
export const SUN = [-0.62, 0.6, 0.5] as const;

export type Look = { front?: { bay: number; inset: number; sill: number; frame: number; brick: number; balconies?: boolean }; walls: string[]; roofs: string[]; ground: string; road: string; green: string; /** The country beyond an inland map's edge. */ wild?: string; /** Colors of pitched tile roofs, where small buildings usually have them. */ tiles?: string[]; /** With `tiles`, gives low houses single slopes, gables and peaks at their own pitch, in these colors. */ clay?: string[]; /** Pines and firs instead of trees with round crowns. */ conifers?: boolean; /** Country roads: no sidewalks, crossings, street lamps or traffic lights. */ country?: boolean; /** How common glass fronts are, where 1 is typical and 0.5 is half as many. */ glass?: number; /** How much of the aerial photo shows on streets and roofs, where 1 is all of it. In narrow streets a photo mostly shows leaning buildings. Parks always show it. */ photo?: number; /** On a hilly map, streets and parks within this many meters of the center are painted in a second, sharper picture. It takes 22 MB of graphics memory. */ close?: number; /** Above this many meters over the map's zero, the ground shows all of the photo. For a mountain beside a town whose photo is from a satellite, too coarse for its streets. */ open?: number; /** The color of bare cliffs in high mountains, where snow in the photo stays white on them. Without it, cliffs are pale granite. */ rock?: string; /** How far the air is clear in a park, or in a city in the mountains, in meters, where 11,000 is typical. Thin mountain air is clearer. */ clear?: number; /** The far edge of the country around a park fades into the sky, for a map seen from high up in clear air. */ fades?: boolean };

/** The time of day. See light.ts. */
const day = /* glsl */ `
  uniform vec3 uSun; uniform vec3 uDisc; uniform vec3 uBeam; uniform vec3 uShade; uniform vec3 uGround; uniform vec3 uGlare; uniform float uDark; uniform float uNight;
`;

export const fog = /* glsl */ `
  ${day}
  uniform vec3 uHorizon; uniform vec3 uMid;
  uniform float uFar;
  uniform float uSnow;
  ${horizon}
  /** Puts the air in front of a color. d: how deep it lies in the picture, at: where it is. Everything outdoors ends with this, so it also gives shade a cooler and sunlight a warmer tone. After Jetpack City, see DATA-LICENSE.md. */
  vec3 haze(vec3 c, float d, vec3 at) {
    float g = dot(c, vec3(0.3, 0.59, 0.11)), day = 1.0 - uNight;
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.22 * day * step(g, 1.0));
    c *= mix(vec3(1.0), mix(vec3(0.95, 1.0, 1.05), vec3(1.03, 1.0, 0.95), smoothstep(0.08, 0.6, g)), day * (0.3 + 0.7 * uAir));
    vec3 way = at - cameraPosition; float t = max(length(way), 0.001); way /= t;
    // Air is thickest near the ground, so towers rise out of it. This is the mean along the line of sight.
    float a = max(cameraPosition.y, 0.0) / 140.0, b = max(at.y, 0.0) / 140.0, low = abs(b - a) < 0.01 ? exp(-a) : (exp(-a) - exp(-b)) / (b - a);
    float much = mix(1.7, 1.2, min(uNight * 4.0, 1.0)) * max(t / uFar - 0.2, 0.0) * (0.45 + 0.9 * low);
    // Blue light is scattered most, so far things turn blue first.
    vec3 through = exp(-much * vec3(0.86, 1.0, 1.2)), air = airAt(way);
    vec3 blue = mix(air, uMid, 0.6 * exp(-much) * uAir * (1.0 - 0.7 * max(dot(way, uDisc), 0.0)));
    return mix(c * through + blue * (1.0 - through), air, smoothstep(uFar * 0.5, uFar * 1.25, d));
  }
`;

/** The real ground from above, sharpest near the center, or wherever the sharper photos were taken. Used only where a city has photos. */
const photo = /* glsl */ `
  #ifdef PHOTO
  uniform sampler2D uPhotoNear; uniform sampler2D uPhotoMid; uniform sampler2D uPhotoFar; uniform float uPhoto; uniform float uTown; uniform float uOpen; uniform vec3 uWidth; uniform vec2 uNearAt; uniform vec2 uMidAt;
  #ifdef STREAMED_SCENERY
    uniform sampler2D uPhotoAtlas; uniform sampler2D uPhotoLookup; uniform vec3 uPhotoGrid; uniform float uPhotoLookupSize;
    vec3 photoAt(sampler2D base, vec2 uv, float grid, float band) {
      vec2 point = vec2(uv.x, 1.0 - uv.y) * grid;
      vec2 cell = floor(point);
      if (min(cell.x, cell.y) >= 0.0 && max(cell.x, cell.y) < grid) {
        vec2 address = (cell + vec2(0.5, band * uPhotoLookupSize + 0.5)) / vec2(uPhotoLookupSize, 3.0 * uPhotoLookupSize);
        float slot = floor(texture2D(uPhotoLookup, address).r * 255.0 + 0.5) - 1.0;
        if (slot >= 0.0) {
          const float columns = ${PHOTO_ATLAS_GRID}.0, stride = ${PHOTO_SIZE + PHOTO_PAD * 2}.0;
          vec2 start = vec2(mod(slot, columns), floor(slot / columns)) * stride + ${PHOTO_PAD}.0;
          return texture2D(uPhotoAtlas, (start + fract(point) * ${PHOTO_SIZE}.0) / (columns * stride)).rgb;
        }
      }
      return texture2D(base, uv).rgb;
    }
  #endif
  #ifdef TILED
  // On the shared map each tile has one photo: its west and north edge, then how wide and deep it is.
  uniform sampler2D uPhotoTile; uniform vec4 uTile;
  vec2 onTile(vec2 at) { return vec2((at.x - uTile.x) / uTile.z, 1.0 - (at.y - uTile.y) / uTile.w); }
  vec3 fromAbove(vec2 at) { return texture2D(uPhotoTile, onTile(at)).rgb; }
  #else
  vec3 fromAbove(vec2 at) {
    vec2 to = vec2(at.x, -at.y);
    vec2 mid = to - uMidAt, near = to - uNearAt;
    float outMid = max(abs(mid.x), abs(mid.y)), outNear = max(abs(near.x), abs(near.y));
    #ifdef STREAMED_SCENERY
    vec3 c = photoAt(uPhotoFar, to / (2.0 * uWidth.z) + 0.5, uPhotoGrid.z, 2.0);
    c = mix(c, photoAt(uPhotoMid, mid / (2.0 * uWidth.y) + 0.5, uPhotoGrid.y, 1.0), 1.0 - smoothstep(0.86 * uWidth.y, 0.993 * uWidth.y, outMid));
    return mix(c, photoAt(uPhotoNear, near / (2.0 * uWidth.x) + 0.5, uPhotoGrid.x, 0.0), 1.0 - smoothstep(0.833 * uWidth.x, 0.992 * uWidth.x, outNear));
    #else
    vec3 c = texture2D(uPhotoFar, to / (2.0 * uWidth.z) + 0.5).rgb;
    c = mix(c, texture2D(uPhotoMid, mid / (2.0 * uWidth.y) + 0.5).rgb, 1.0 - smoothstep(0.86 * uWidth.y, 0.993 * uWidth.y, outMid));
    return mix(c, texture2D(uPhotoNear, near / (2.0 * uWidth.x) + 0.5).rgb, 1.0 - smoothstep(0.833 * uWidth.x, 0.992 * uWidth.x, outNear));
    #endif
  }
  #endif
  #endif
`;
/** Light from the sky on something that faces n: warm from the side of the sun, blue from the other. An overcast sky lights every side alike. Comes after `fog`. */
const yardLight = /* glsl */ `
  #ifdef COURTYARD
  ${porchLighting}
  uniform sampler2D uCourtyard;
  uniform vec2 uCorner;
  vec2 surrounding(vec2 p) {
    vec2 uv = (p-uCorner)/256., d = abs(uv-.5);
    return texture2D(uCourtyard,uv).rg*(1.-smoothstep(.40,.49,max(d.x,d.y)));
  }
  #endif
`;

export const skylight = /* glsl */ `
  vec3 skylight(vec3 n) {
    vec2 sunny = uDisc.xz / max(length(uDisc.xz), 0.001);
    return mix(vec3(0.46, 0.51, 0.60), vec3(0.62, 0.67, 0.75), 0.5 + 0.5 * n.y) * mix(vec3(1.0), mix(vec3(0.90, 0.96, 1.05), vec3(1.10, 1.03, 0.95), 0.5 + 0.5 * dot(n.xz, sunny)), (1.0 - uNight) * uAir);
  }
`;
/** Whether the sun reaches a spot, or another building is in the way. */
export const sunlight = /* glsl */ `
  #ifdef PHOTO
  uniform sampler2D uSunMap; uniform mat4 uSunView; uniform float uShaded;
  #ifdef HILLS
  // On slopes, shadows can't be flattened onto the ground, so a second, wider map carries them to the edge of the city.
  uniform sampler2D uWideMap; uniform mat4 uWideView;
  float wide(vec3 p) {
    vec3 s = (uWideView * vec4(p, 1.0)).xyz * 0.5 + 0.5;
    if (max(abs(s.x - 0.5), abs(s.y - 0.5)) > 0.495) return 1.0;
    vec2 size = vec2(textureSize(uWideMap, 0)), at = s.xy * size - 0.5, f = fract(at);
    float open = 0.0;
    for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) open += (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) * step(s.z - 0.0002, texture2D(uWideMap, (floor(at) + 0.5 + vec2(float(i), float(j))) / size).r);
    return open;
  }
  #endif
  float reached(vec3 p, vec3 n) {
    vec3 s = (uSunView * vec4(p + n * 1.6, 1.0)).xyz * 0.5 + 0.5;
    float edge = max(abs(s.x - 0.5), abs(s.y - 0.5));
    #ifdef HILLS
    if (uShaded < 0.5) return 1.0;
    float past = edge > 0.42 ? wide(p + n * 1.6) : 1.0;
    if (edge > 0.495) return past;
    #else
    float past = 1.0;
    if (uShaded < 0.5 || edge > 0.495) return 1.0;
    #endif
    float open = 0.0;
    // The outer samples count by how far the spot sits into its cell, so an edge is a smooth line instead of steps.
    vec2 size = vec2(textureSize(uSunMap, 0)), at = s.xy * size - 0.5, f = fract(at);
    for (int i = -1; i <= 2; i++) for (int j = -1; j <= 2; j++) open += (i == -1 ? 1.0 - f.x : i == 2 ? f.x : 1.0) * (j == -1 ? 1.0 - f.y : j == 2 ? f.y : 1.0) * step(s.z - 0.0002, texture2D(uSunMap, (floor(at) + 0.5 + vec2(float(i), float(j))) / size).r);
    return mix(open / 9.0, past, smoothstep(0.42, 0.495, edge));
  }
  #endif
`;

export const buildingVertex = /* glsl */ `
  attribute vec2 aWall; // window bays along the wall, meters up (up is -1 on roofs)
  attribute vec4 aTurn; attribute vec2 aLow; // which way it faces, with what is known (0 to 3) and the facade in one number, then seed and height in meters
  #ifdef PAINT
  attribute vec4 aPaint; flat varying vec3 vPaint; // its real color, or below 0 when nobody recorded one, which the fourth number of aPaint says
  #ifdef SURFACES
  uniform bool uPainted;
  #endif
  #endif
  varying vec2 vWall; flat varying vec4 vBuild; varying vec3 vNormal2; varying vec3 vPos; varying float vDist;
  void main() {
    vWall = aWall; vPos = position;
    float both = floor(aTurn.w * 32767.0 + 0.5), known = floor(both / 8.0);
    vBuild = vec4(aLow.x, known, both - known * 8.0, aLow.y); vNormal2 = aTurn.xyz;
    #ifdef PAINT
    vPaint = aPaint.a > 0.5 ? aPaint.rgb : vec3(-1.0);
    #ifdef SURFACES
    if (!uPainted) vPaint = vec3(-1.0);
    #endif
    #endif
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

/** Facades. The map doesn't say which one a real building has, so each is picked by height. */
export const FACADE = { punched: 0, glass: 1, ribbon: 2, piers: 3, plant: 4, plain: 5, lit: 6, flood: 7 } as const;

export const buildingFragment = /* glsl */ `
  #ifdef MODEL
  #define ROOF 0.25
  #else
  #define ROOF 0.9
  #endif
  ${fog}
  ${photo}
  ${sunlight}
  ${yardLight}
  ${skylight}
  uniform vec3 uTone[4]; uniform float uHelp; uniform float uShow; uniform vec3 uWalls[6]; uniform vec3 uRoofs[3]; uniform float uStorm; uniform float uHours; uniform vec3 uSky;
  ${mirror}
  // The shared map draws many places at once, so it has no style of its own.
  #ifdef TILED
  #define uDistrict (-1.0)
  #else
  uniform float uDistrict;
  #endif
  varying vec2 vWall; flat varying vec4 vBuild; varying vec3 vNormal2; varying vec3 vPos; varying float vDist;
  uniform vec4 uFront; // inset, sill, frame contrast, brick threshold
  #ifdef SURFACES
  uniform sampler2D uSurfaces;
  uniform bool uSurfacesReady;
  // Project onto the face in meters, not window bays. The second axis runs up the roof slope.
  vec2 surface(vec3 n, bool roof, float tall, vec3 paint, vec3 dx, vec3 dy, vec3 eye, float sun) {
    bool tiles = roof && abs(n.y) < 0.99;
    bool brick = !roof && tall < 40.0 && paint.r > uFront.w * paint.b && paint.r < 0.7;
    bool concrete = roof || tall > 40.0 || paint.r < 1.1 * paint.b;
    vec2 size = tiles ? vec2(2.0) : brick ? vec2(1.2, 0.825) : concrete ? vec2(3.0, 2.1) : vec2(2.0);
    vec3 across = roof && !tiles ? vec3(1.0, 0.0, 0.0) : normalize(vec3(n.z, 0.0, -n.x));
    mat2x3 axes = mat2x3(across / size.x, cross(n, across) / size.y);
    vec2 uv = vPos * axes, du = dx * axes, dv = dy * axes;
    vec4 sampleHere = textureGrad(uSurfaces, uv, du, dv);
    float grain = (tiles ? sampleHere.a : brick ? sampleHere.r : concrete ? sampleHere.b : sampleHere.g) - 128.0 / 255.0;
    float light = 0.0;
    if (vDist < 85.0 && sun > 0.0 && uNight < 1.0) {
      // Estimate relief along the sun with one nearby sample at the same mip level.
      vec4 sampleSun = textureGrad(uSurfaces, uv + 0.025 * (uSun * axes), du, dv);
      float toward = (tiles ? sampleSun.a : brick ? sampleSun.r : concrete ? sampleSun.b : sampleSun.g) - 128.0 / 255.0;
      float depth = tiles ? 0.65 : brick ? 0.55 : concrete ? 0.28 : 0.18;
      float slope = clamp((grain - toward) * depth, -0.16, 0.16);
      // Tile catches a tighter highlight than rough masonry. Dark joints stay matte.
      float shine = tiles ? 0.09 : brick ? 0.012 : concrete ? 0.025 : 0.04;
      float glint = pow(max(dot(reflect(-eye, n), uSun), 0.0), tiles ? 16.0 : 4.0);
      light = (slope + shine * glint * (1.0 + 2.0 * grain)) * sun * (1.0 - uNight) * (1.0 - smoothstep(25.0, 85.0, vDist));
    }
    return vec2(grain, light);
  }
  #endif
  #ifdef PAINT
  flat varying vec3 vPaint;
  #endif
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  // How much of a pixel this wide falls between a and b in each repeat. Far away it settles on the average, so walls never shimmer.
  float upTo(float x, float a, float b) { return floor(x) * (b - a) + clamp(fract(x) - a, 0.0, b - a); }
  // Two neighboring bands share both pixel endpoints and the center cut.
  vec2 adjacent(float x, float split, float end, float w) {
    w=max(w,.001);
    vec2 p=x+vec2(-.5,.5)*w;
    vec2 lo=min(fract(p),vec2(split));
    vec2 hi=clamp(fract(p)-split,0.,end-split);
    return ((floor(p.y)-floor(p.x))*vec2(split,end-split)+vec2(lo.y-lo.x,hi.y-hi.x))/w;
  }
  float band(float x, float a, float b, float w) { w = max(w, 0.001); return (upTo(x + w * 0.5, a, b) - upTo(x - w * 0.5, a, b)) / w; }
  void main() {
    float seed = vBuild.x, kind = vBuild.y, facade = vBuild.z, tall = vBuild.w;
    vec3 n = normalize(vNormal2), eye = normalize(cameraPosition - vPos);
    bool roof = vWall.y < 0.0;
    // The back of a parapet, seen across the roof.
    bool inner = !roof && dot(n, eye) < 0.0;
    if (inner) n = -n;
    float sun = max(dot(n, uSun), 0.0) * (1.0 - uStorm * 0.75);
    #ifdef PHOTO
    if (sun > 0.0) sun *= reached(vPos, n);
    #endif
    float pick = hash(vec3(seed, 1.7, 4.2));
    vec3 paint = roof ? uRoofs[0] : uWalls[0];
    if (roof) { for (int i = 1; i < 3; i++) if (pick * 3.0 >= float(i)) paint = uRoofs[i]; }
    else { for (int i = 1; i < 6; i++) if (pick * 6.0 >= float(i)) paint = uWalls[i]; }
    paint *= 0.93 + 0.14 * hash(vec3(seed, 8.1, 2.6));
    // Towers are mostly stone, concrete and metal, rarely brick.
    if (!roof) paint = mix(paint, vec3(1.03, 1.0, 0.95) * (dot(paint, vec3(0.3, 0.59, 0.11)) * 0.7 + 0.2), smoothstep(40.0, 75.0, tall) * 0.8);
    if (facade > 3.5 && facade < 4.5) paint = vec3(0.60, 0.61, 0.62) * (0.85 + 0.3 * pick);
    bool known = false;
    #ifdef PAINT
    known = vPaint.x >= 0.0;
    // Recorded colors are often stronger than the real thing.
    if (known) paint = mix(vPaint, vec3(dot(vPaint, vec3(0.3, 0.59, 0.11))), 0.25);
    #endif

    vec3 glass = vec3(0.0);
    float pane = 0.0, lamp = 0.0, gloss = 0.0;
    vec3 seen = vec3(0.0);
    #ifdef SURFACES
    // Kind 3 includes contributed sections in the same mesh as ordinary buildings.
    vec3 dx = dFdx(vPos), dy = dFdy(vPos);
    float grain = 1.0, relief = 0.0;
    if (uSurfacesReady && vDist < 220.0 && kind < 2.5 && facade < 3.5 && (roof || facade < 0.5 || facade > 1.5)) {
      float strength = 1.0 - smoothstep(45.0, 220.0, vDist);
      vec2 material = surface(n, roof, tall, paint, dx, dy, eye, sun);
      grain += strength * material.x;
      relief = material.y;
    }
    if (!roof) paint *= grain;
    #endif
    if (roof) {
      float pictured = 0.0;
      #ifdef PHOTO
      // Low roofs show the real one. Photos lean on tall buildings, so those keep a typical roof.
      if (!known && facade < 3.5 && n.y > ROOF) {
        pictured = uPhoto * (1.0 - smoothstep(26.0, 48.0, tall));
        paint = mix(paint, fromAbove(vPos.xz), pictured * uTown * 0.92);
      }
      #endif
      if (!known && uDistrict>=0.0 && facade<3.5){
        vec3 zinc=uDistrict==2.0?vec3(.36,.45,.56):uDistrict==3.0?vec3(.32,.36,.40):vec3(.53,.50,.46);

        bool euro=uDistrict>1.5;
        float course=dot(vPos.xz,pick>.5?vec2(.91,.41):vec2(-.41,.91))/(euro?.75:2.4);
        float blur=fwidth(course);
        float roofSeam=band(course,.0,.055,blur)-band(course,.055,.125,blur);
        float fade=1.0-smoothstep(.3,1.0,blur);
        // Only for roofs that the photo doesn't show, so real colors stay.
        paint=mix(paint,zinc*(.70+.56*pick),(euro?.75:.33)*(1.0-pictured));
        paint*=1.0+.45*roofSeam*fade;
        if(!euro)paint*=1.0-.11*band(vPos.z*.33,0.,.06,fwidth(vPos.z*.33))*fade;
      }
      // Weathering, which fades before it could shimmer.
      float close = 1.0 - smoothstep(500.0, 1800.0, vDist);
      #ifdef TERRACES
      if (tall < 14.0 && kind < 2.5 && n.y > .98) {
        vec2 slab = mat2(.8,.6,-.6,.8) * vPos.xz / 2.6;
        #ifdef COURTYARD
        // Differentiate whitewashed and weathered cement terraces by building.
        float coat = hash(vec3(seed,5.3,7.4));
        float dryRoof = smoothstep(.32,.87,coat);
        vec2 drift = vPos.xz*vec2(.54,.78) + seed*19.;
        float staining = sin(drift.x+.46*sin(drift.y*2.))*sin(drift.y+sin(drift.x*1.7));
        paint *= mix(vec3(.91,.86,.82),vec3(1.14,1.14,1.13),dryRoof);
        paint *= 1.+close*(.038*staining+.024*sin(drift.x*3.+drift.y));
        slab += vec2(seed,coat)*5.;
        #endif
        vec2 aa = fwidth(slab);
        float joints = max(band(slab.x, .0,.018,aa.x),band(slab.y,.0,.018,aa.y));
        paint *= vec3(1.02,.996,.95) * (.95 + .08 * pick - .23 * joints * close);
      }
      #endif
      paint *= 1.0 + close * (facade > 2.5 && facade < 3.5 ? 0.0 : 0.045) * sin(vPos.x * 0.31 + 2.0 * sin(vPos.z * 0.17 + seed)) * sin(vPos.z * 0.27 + seed);
      #ifndef MODEL
      // A pitched roof is laid in rows of tiles up its slope, or in long sheets when it is pale metal, with a ridge along the top and a gutter at its foot. Each fades before it could shimmer.
      float below = vWall.x, above = -1.0 - vWall.y;
      if (below + above > 0.7 && n.y > 0.5 && n.y < 0.975 && tall < 30.0) {
        float lean = sqrt(1.0 - n.y * n.y), across = dot(vPos.xz, normalize(vec2(-n.z, n.x)));
        vec2 at = vec2(across, above / lean), px = fwidth(at);
        float size = max(px.x, px.y);
        if (min(paint.r, min(paint.g, paint.b)) > 0.5) {
          paint *= 1.03 - 0.2 * band(at.x / 0.9, 0.0, 0.12, px.x / 0.9);
          #ifdef SURFACES
          grain = 1.0;
          relief = 0.0;
          #endif
        }
        else {
          float row = at.y / 0.36, line = at.x / 0.3 + 0.5 * mod(floor(row), 2.0), one = hash(vec3(floor(line), floor(row), seed)), some = hash(vec3(floor(at.x / 1.5), floor(at.y / 1.08), seed));
          paint *= 1.07 - 0.26 * band(row, 0.0, 0.27, px.y / 0.36);
          paint *= 1.0 - 0.16 * band(line, 0.0, 0.16, px.x / 0.3) * (1.0 - smoothstep(0.08, 0.2, size));
          paint *= 1.0 + 0.17 * (one - 0.5) * (1.0 - smoothstep(0.1, 0.3, size)) + 0.09 * (some - 0.5) * (1.0 - smoothstep(0.4, 1.1, size));
        }
        float edge = max(px.y, 0.03), shown = 1.0 - smoothstep(0.5, 1.6, size);
        paint *= 1.0 + 0.22 * shown * (1.0 - smoothstep(0.24, 0.24 + edge, below / lean)) - 0.16 * shown * smoothstep(0.24, 0.24 + edge, below / lean) * (1.0 - smoothstep(0.34, 0.34 + edge * 1.5, below / lean));
        paint = mix(paint, vec3(0.42, 0.43, 0.44), 0.75 * shown * (1.0 - smoothstep(0.13, 0.13 + edge, at.y)));
      }
      #endif
      // The underside of the eaves.
      if (dot(n, eye) < 0.0) {
        paint *= 0.55;
        #ifdef SURFACES
        relief = 0.0;
        #endif
      }
      #ifdef SURFACES
      else paint *= grain;
      #endif
      paint = mix(paint, vec3(1.14, 1.13, 1.12), uSnow * 0.92);
    } else if (inner) paint *= 0.9;
    else if (facade > 3.5) {
      float w = fwidth(vWall.y / 0.6);
      if (facade < 4.5) paint *= 1.0 - 0.3 * band(vWall.y / 0.6, 0.0, 0.45, w);
    } else {
      // Taller buildings have a higher ground floor. The rest divides into whole floors under the parapet.
      float base = tall > 12.0 ? 4.6 : 0.0, top = tall > 7.0 ? 1.2 : 0.3;
      #ifdef TERRACES
      if (tall < 14.0 && kind < 2.5) top = .74;
      #endif
      float span = max(2.6, tall - base - top), floors = max(1.0, floor(span / 3.5 + 0.5));
      vec2 at = vec2(vWall.x, (vWall.y - base) / span * floors);
      vec2 px = fwidth(at);
      float near = 1.0 - smoothstep(0.35, 0.9, max(px.x, px.y));
      vec4 hole = facade < 0.5 ? vec4(0.27, 0.73, 0.28, 0.80) : facade < 1.5 ? vec4(0.035, 0.965, 0.0, 1.0) : facade < 2.5 ? vec4(0.02, 0.98, 0.36, 0.86) : vec4(0.2, 0.8, 0.0, 1.0);
      float body = smoothstep(-0.02, 0.02, at.y) * (1.0 - smoothstep(floors - 0.02, floors + 0.02, at.y));
      // The style's own wall colors come first, so the depth around each window takes them too.
      vec3 limestone=vec3(.89,.825,.70);
      if(!known && uDistrict>=0.0){
        if(uDistrict==2.0) paint=mix(paint,limestone,.53);
        if(uDistrict==3.0) paint=mix(paint,pick<.32?vec3(.58,.32,.23):limestone,.58);
        if(uDistrict==1.0 && tall<49.0) paint=mix(paint,vec3(.64,.32,.215),.46);
      }
      // How much of each window is left for the style to draw. Separate windows already have their own frame, sill and depth.
      float plainWindow = 1.0;
      #ifdef TERRACES
      if (tall < 14.0 && kind < 2.5) {
        float fade = 1.0 - smoothstep(100.0, 300.0, vDist);
        float strip = band(at.x,.04,.17,px.x) * body;
        float cap = smoothstep(tall-.23,tall-.12,vWall.y);
        float baseStone = 1.0-smoothstep(.36,.46,vWall.y);
        vec3 stone = mix(vec3(.46,.37,.30),vec3(.65,.61,.53),pick);
        paint = mix(paint,stone,fade*max(baseStone,strip*.84));
        #ifdef COURTYARD
        // Recessed surrounds and narrow cladding courses on the plinth and piers.
        float pier = band(at.x,.035,.22,px.x)*body;
        float groove = band(fract(vWall.y*3.),.0,.085,min(.5,fwidth(vWall.y)*3.));
        float finish = fade*max(pier,baseStone)*(1.-smoothstep(.08,.28,fwidth(vWall.y)));
        paint = mix(paint,mix(vec3(.49,.31,.22),stone,pick)*(1.-.33*groove),finish);
        // A recessed stone bay changes material at the floor band.
        float bay = 1.-smoothstep(.1,.24,abs(at.x-.5));
        float panel = band(at.y,.03,.245,px.y)*bay*body*fade;
        paint = mix(paint,stone*vec3(.85,.81,.73),panel*.58*step(.57,pick));
        float hood = band(at.y,.79,.94,px.y)*body;
        paint *= 1.+fade*(.15*cap-.24*hood-.13*band(at.x,.22,.28,px.x)*body);
        #endif
        paint *= 1.0 + fade*(.11*cap + body*(.13*band(at.y,.90,.99,px.y) - .34*band(at.y,.8,.9,px.y)));
      }
      #endif
      #if defined(SURFACES) || defined(TILED)
      bool separate = kind < 2.5 && facade < 0.5 && tall < 40.0;
      float local = 1.0 - smoothstep(24.0, 40.0, tall);
      if (separate) {
        plainWindow = 1.0 - local;
        float inset = uFront.x + (pick - 0.5) * 0.06;
        hole = mix(hole, vec4(inset, 1.0 - inset, uFront.y, 0.82), local);
      }
      #endif
      pane = band(at.x, hole.x, hole.y, px.x) * band(at.y, hole.z, hole.w, px.y) * body;

      // Behind the reflection, glass is dark and a little colored.
      float tint = hash(vec3(seed, 5.3, 9.4));
      glass = tint < 0.35 ? vec3(0.21, 0.29, 0.36) : tint < 0.6 ? vec3(0.23, 0.30, 0.31) : tint < 0.8 ? vec3(0.17, 0.20, 0.24) : vec3(0.34, 0.44, 0.52);
      if (known && facade > 0.5 && facade < 1.5) glass = mix(glass, paint * vec3(0.56, 0.64, 0.70), 0.75);
      vec2 cell = floor(at);
      float odd = hash(vec3(cell, seed));
      // It mirrors the sky and the street, most at a glancing angle. No two panes hang quite straight, so each shows its own piece.
      bool front = facade > 0.5 && facade < 1.5;
      float graze = pow(1.0 - max(dot(n, eye), 0.0), 4.0);
      vec3 over2 = vec3(-n.z, 0.0, n.x), lean = vec3(odd - 0.5, hash(vec3(cell, seed + 1.0)) - 0.5, 0.0) * (front ? 0.014 : 0.03);
      lean.xy += (fract(at) - 0.5) * (front ? 0.01 : 0.02);
      vec3 out2 = reflect(-eye, normalize(n + (over2 * lean.x + vec3(0.0, lean.y, 0.0)) * near));
      // The search for buildings is the dear part, so it stops where windows get too small to show them: sooner for ordinary windows.
      float traced = 0.0;
      #ifdef MIRROR
      if (pane > 0.02) traced = 1.0 - (front ? smoothstep(400.0, 700.0, vDist) : smoothstep(150.0, 300.0, vDist));
      if (traced > 0.0) seen = mirrored(vPos + n * 0.5, out2, vPos.y - vWall.y, 1.0 - smoothstep(180.0, 450.0, vDist));
      #endif
      if (traced < 1.0) seen = mix(out2.y > 0.0 ? skyIn(out2) : streetIn(out2), seen, traced);
      // Coated glass keeps the reds for itself, less so when the light itself is red.
      if (front) seen *= mix(vec3(1.0), vec3(0.80, 0.96, 1.12), 0.8 * uAir * smoothstep(0.1, 0.4, uDisc.y));
      gloss = (front ? 0.5 : 0.3) + (front ? 0.45 : 0.5) * graze + (odd - 0.5) * 0.1 * near;
      seen += uGlare * vec3(1.0, 0.965, 0.933) * pow(max(dot(reflect(-eye, n), normalize(uDisc * vec3(1.0, 0.8333, 1.0))), 0.0), 10.0) * 0.35 * (1.0 - uStorm);
      // The slab edge behind the glass, at every floor.
      if (facade > 0.5 && facade < 1.5) glass *= 1.0 - 0.3 * band(at.y, 0.0, 0.24, px.y);
      if (facade > 2.5) glass = mix(glass, paint * 0.62, band(at.y, 0.0, 0.32, px.y));
      // Blinds drawn in some windows, and a lamp on in a few.
      vec2 within = fract(at);
      if (hash(vec3(cell.yx, seed + 6.0)) > 0.72) glass = mix(glass, vec3(0.70, 0.68, 0.63), near * (facade > 0.5 && facade < 1.5 ? 0.2 : 0.45) * smoothstep(0.5, 0.54, within.y));
      if (hash(vec3(cell.yx, seed + 3.0)) > 0.982) glass = mix(glass, vec3(0.93, 0.80, 0.60), near * 0.6);
      // After dark, some buildings are busier than others, and some floors are empty. Further away, windows join into larger patches, so a tower always sparkles instead of blurring.
      if (uNight > 0.0) {
        float busy = 0.12 + 0.4 * hash(vec3(seed, 3.3, 7.7)), lod = max(0.0, log2(max(px.x, px.y) * 2.2)), step0 = floor(lod);
        for (int i = 0; i < 2; i++) {
          float size = exp2(step0 + float(i)); vec2 patch2 = floor(at / size);
          float share = busy * (hash(vec3(patch2.y, seed, 1.1)) > 0.3 ? 1.25 : 0.4), one = step(1.0 - share, hash(vec3(patch2.yx, seed + 3.0))) * (0.55 + 0.45 * hash(vec3(patch2, seed)));
          lamp += (i == 0 ? 1.0 - fract(lod) : fract(lod)) * mix(busy * 0.45, one, 1.0 / (1.0 + 0.3 * (step0 + float(i))));
        }
      }
      // Keep the simple edge shadow where the inset is too small to resolve.
      vec3 unshaded = glass;
      if (facade < 0.5 || facade > 1.5) glass *= 1.0 - near * 0.45 * max(smoothstep(hole.w - 0.13, hole.w, within.y) * step(hole.w, 0.95), 1.0 - smoothstep(hole.x, hole.x + 0.09, within.x));
      // A sill or slab line catches the light under each row.
      if (facade < 0.5 || (facade > 1.5 && facade < 2.5)) {
        float sill = band(at.y, hole.z - 0.09, hole.z, px.y);
        #if defined(SURFACES) || defined(TILED)
        // Narrow trim disappears before it can shimmer. Keep the original floor line in the distance.
        if (separate && vDist < 180.0) {
          float detail = local * body * (1.0 - smoothstep(0.025, 0.12, max(px.x, px.y))) * (1.0 - smoothstep(90.0, 180.0, vDist));
          if (detail > 0.0 && pane > 0.0 && uNight < 1.0) {
            // Trace through the opening to the glass, stopping short of the next bay at grazing angles.
            vec3 across = vec3(n.z, 0.0, -n.x);
            vec2 view = vec2(dot(eye, across), eye.y);
            vec2 shift = 0.05 * view / max(0.32, dot(n, eye));
            vec2 back = within - shift;
            vec2 edge = min(back - hole.xz, hole.yw - back);
            vec2 width = max(px * 0.5, vec2(0.001));
            vec2 reveal = (1.0 - smoothstep(-width, width, edge)) * smoothstep(vec2(0.0), width, abs(shift));
            float jamb = 0.43 + 0.38 * sun * max(0.0, sign(view.x) * dot(across, uSun));
            float ledgeLight = view.y > 0.0 ? 0.72 + 0.35 * sun : 0.34;
            vec3 inset = unshaded * (0.68 + 0.32 * smoothstep(0.0, 0.065, min(edge.x, edge.y)));
            inset = mix(inset, paint * jamb, reveal.x);
            inset = mix(inset, paint * ledgeLight, reveal.y);
            glass = mix(glass, inset, detail * (1.0 - uNight));
            gloss *= 1.0 - max(reveal.x, reveal.y) * detail * (1.0 - uNight);
          }
          float rim = 0.022 + 0.014 * pick;
          float surround = band(at.x, hole.x - rim, hole.y + rim, px.x) * band(at.y, hole.z - rim, hole.w + rim, px.y);
          paint *= 1.0 + detail * uFront.z * surround;
          float ledge = band(at.x, hole.x - 0.06, hole.y + 0.06, px.x);
          sill *= mix(1.0, 1.8 * ledge, detail);
          #ifdef SURFACES
          if (uSurfacesReady && uNight < 1.0) paint *= 1.0 - 0.14 * detail * ledge * (1.0 - uNight) * band(at.y, hole.z - 0.13, hole.z - 0.09, px.y);
          #endif
        }
        #endif
        paint *= 1.0 + 0.12 * sill - 0.10 * band(at.y, 0.0, 0.06, px.y);
      }
      if (facade > 0.5 && facade < 1.5) paint = mix(paint, vec3(0.55, 0.60, 0.64), known ? 0.2 : 0.75);

      if(!known && uDistrict>=0.0){
        float crisp=1.0-smoothstep(280.0,940.0,vDist);
        vec2 revealPair=adjacent(at.x,.155,.24,px.x);
        float pier=revealPair.x, reveal=revealPair.y;
        float cornice=band(at.y,.82,.99,px.y);
        float sill=band(at.y,.18,.255,px.y);
        vec3 bronze=vec3(.54,.36,.22);
        if(uDistrict==0.0 && tall>38.0){
          glass=mix(glass,vec3(.145,.265,.34),.34);
          paint=mix(paint,pick>.45?bronze:vec3(.68,.73,.74),.43);
        }
        float vert=uDistrict==0.0?1.0:.36;
        float trim=crisp*body, bay=trim*plainWindow;
        paint*=1.0+bay*(.31*pier-.42*reveal-.34*cornice+.25*sill);
        pane*=1.0-bay*vert*pier;
        glass*=1.0-bay*(.4*reveal+.26*cornice);

        float crown=smoothstep(tall-5.0,tall-4.0,vWall.y);

        float grouping=band(at.y/3.,.91,1.,px.y/3.);
        if(uDistrict<1.5 && tall>38.){
          // Group unpainted office bays into vertical stone piers, curtain wall, or bronze ribbons.
          float stoneTower=step(.64,pick), bronzeTower=1.-step(.29,pick);
          float blue=1.-stoneTower-bronzeTower;
          float upper=smoothstep(0.,tall,vWall.y);
          vec2 jamb=adjacent(at.x/3.,.135+.085*stoneTower,.195+.085*stoneTower,px.x/3.);
          float fin=jamb.x, shadow=jamb.y;
          float ribbon=band(at.y,.01,.26,px.y);
          float frame=max(fin*(1.-.76*bronzeTower),max(grouping*(.52+.48*bronzeTower),ribbon*(.27+.73*bronzeTower)));
          vec3 metal=vec3(.48,.57,.61)*blue+vec3(.445,.345,.265)*bronzeTower+limestone*stoneTower;
          vec3 sky=mix(vec3(.055,.116,.155),vec3(.39,.69,.83),upper);
          sky=mix(sky,mix(vec3(.063,.077,.09),vec3(.445,.47,.49),upper),bronzeTower);
          float edge=band(at.y/3.,.88,.92,px.y/3.);
          float strength=.889*trim;
          paint=mix(paint,metal*(.83+.28*fin+.21*edge-.41*shadow),strength);
          pane*=1.-strength*frame;
          glass=mix(glass,sky,.61*strength);
          glass*=1.-strength*(.34*shadow+.27*grouping+.15*ribbon);
          float attic=smoothstep(tall-10.,tall-8.,vWall.y);
          float louver=band(at.y*3.,.18,.66,px.y*3.);
          float crownBand=attic*trim;
          glass=mix(glass,vec3(.12,.16,.19)*(.72+.48*louver),crownBand*.84);
          pane*=1.-crownBand*max(.4*stoneTower,.85*fin);
          paint=mix(paint,metal,crownBand);
        }else{
          float pilaster=band(at.x/3.,.0,.095,px.x/3.);
          float ledge=band(at.y,.86,.965,px.y);
          paint*=1.+trim*(.26*ledge*plainWindow-.52*grouping+.21*pilaster);
          if(uDistrict==1.)paint=mix(paint,vec3(.61,.29,.19),.3*trim);
          if(uDistrict==2.)glass=mix(glass,vec3(.14,.20,.23),.35*trim);
          if(uDistrict==3.)paint=mix(paint,vec3(.82,.77,.68),.42*pilaster*trim);
        }
        paint=mix(paint,uDistrict==2.0?vec3(.31,.37,.45):limestone,.56*crown*crisp);
      }
      // Shopfronts and lobbies along the street.
      if (base > 0.0 && vWall.y < base) {
        float w = fwidth(vWall.y), shop = band(vWall.x * 0.5, 0.06, 0.94, px.x * 0.5) * smoothstep(0.5 - w, 0.5 + w, vWall.y) * (1.0 - smoothstep(3.6 - w, 3.6 + w, vWall.y));
        pane = shop; gloss *= 0.5;
        glass = mix(vec3(0.17, 0.20, 0.23), vec3(0.80, 0.66, 0.46), 0.42 * hash(vec3(floor(vWall.x * 0.5), seed, 2.0)) * near);
        // Where the hours of real shops are known, this made-up light steps back, so the open ones stand out.
        lamp = (0.3 + 0.6 * hash(vec3(floor(vWall.x * 0.5), seed, 2.0))) * (1.0 - 0.6 * uHours);
      }
      #if defined(TERRACES) && defined(COURTYARD)
      if (kind < .5 && tall > 3. && tall < 12. && vDist < 150.) {
        float detail = 1.-smoothstep(80.,150.,vDist);
        float variant = hash(vec3(seed,7.,3.));
        float x = fract(at.x), y = fract(at.y);
        float front = step(.45,abs(n.z));
        float entry = front*step(abs(floor(at.x)-floor(variant*2.)),.1);
        float arch = band(at.x,.045,.955,px.x)*band(at.y,.01,.84,px.y);
        float door = entry*arch*body*detail*(1.-step(1.,at.y));
        vec3 timber = mix(vec3(.18,.115,.084),vec3(.31,.20,.12),variant);
        vec3 metal = mix(vec3(.115,.15,.16),vec3(.25,.26,.24),variant);
        float boards = band(at.y*15.,.08,.92,px.y*15.);
        float stile = band(at.x,.48,.52,px.x);
        vec3 gate = mix(metal,timber,step(.44,variant))*(.63+.49*boards);
        gate = mix(gate,metal*.53,max(stile,step(.71,y)));
        gate += vec3(.42,.32,.16)*band(at.x,.435,.46,px.x)*band(at.y,.32,.46,px.y);
        paint = mix(paint,gate,door);
        pane *= 1.-door;
        float grille = max(band(at.x*9.,.0,.095,px.x*9.),band(at.y*5.,.0,.08,px.y*5.));
        glass *= 1.-mix(.22,.64,step(.56,variant))*grille*detail;
        // Quieter neighbouring elevations, with different sill heights and cladding.
        float wallMask = body*detail*(1.-door);
        float trimLine = band(at.y,.78,.87,px.y);
        if (variant < .32) {
          vec2 course = vWall.xy/vec2(.235,.085);
          course.x += .5*mod(floor(course.y),2.);
          vec2 joint = abs(fract(course)-.5);
          float groutWidth=clamp(max(px.x,px.y)*6.,.01,.15);
          float mortar=smoothstep(.45-groutWidth,.52,max(joint.x,joint.y))*(1.-smoothstep(10.,32.,vDist));
          vec3 brick = mix(vec3(.49,.245,.16),vec3(.7,.55,.41),mortar);
          brick*=.83+.29*hash(vec3(floor(course),seed));
          paint = mix(paint,brick,.9*wallMask*(1.-trimLine));
        } else if(variant < .68) {
          pane *= 1.-wallMask*(1.-band(at.y,.32,.79,px.y));
          paint = mix(paint,vec3(.84,.81,.735),wallMask*.73);
          paint = mix(paint,timber,wallMask*trimLine*.75);
        } else {
          paint = mix(paint,vec3(.59,.555,.5),.51*wallMask);
          pane *= 1.-wallMask*band(at.x,.66,.98,px.x);
        }
        float screen = band(at.x,.11,.89,px.x)*band(at.y,.08,.37,px.y)*step(1.,at.y)*body;
        float rails = max(band(at.x*14.,.04,.21,px.x*14.),band(at.y,.32,.37,px.y));
        float balcony = screen*rails*front*detail*step(.81,variant);
        pane *= 1.-balcony;
        paint = mix(paint,metal,balcony);
      }
      #endif
      // A cap along the top, with its shadow just below.
      float w = fwidth(vWall.y), cap = smoothstep(tall - top - w, tall - top + w, vWall.y);
      paint *= 1.0 + 0.10 * cap;
      paint *= 1.0 - 0.16 * smoothstep(tall - top - 0.7 - w, tall - top - 0.1, vWall.y) * (1.0 - cap);
    }

    // The "needs help" view tints each building by how much is known about it.
    vec3 tone = uTone[0];
    for (int i = 1; i < 4; i++) if (kind > float(i) - 0.5) tone = uTone[i];
    paint = mix(paint, tone, uHelp * (roof ? 0.8 : 0.6)); glass = mix(glass, tone, uHelp * 0.35);

    vec3 ambient = uShade * skylight(n);
    vec3 light = ambient + uBeam * sun * 0.7;
    vec3 lit = mix(paint * light, mix(glass * (0.72 * uShade + 0.34 * light), seen, gloss * (1.0 - uHelp * 0.35)), pane);
    #ifdef SURFACES
    lit += uBeam * relief * (1.0 - pane) * (1.0 - uHelp) * (roof ? 1.0 - uSnow : 1.0);
    #endif
    // Ceiling lights are brighter than the floor beneath them.
    lamp *= 0.72 + 0.4 * smoothstep(0.0, 1.0, fract(max(vWall.y, 0.0) / 3.5));
    float warm = hash(vec3(seed, 2.9, 5.1));
    vec3 lamps = mix(vec3(1.0, 0.72, 0.40), vec3(0.86, 0.90, 0.92), warm * warm) * lamp * pane * uNight;
    // Walls darken near the street, where less sky reaches them.
    #ifdef HILLS
    float over = roof || (facade > 3.5 && facade < 4.5) ? tall : vWall.y;
    #else
    float over = vPos.y;
    #endif
    lit *= mix(0.72, 1.0, smoothstep(0.0, 14.0, over));
    // Sunny streets throw warm light back up the walls.
    if (!roof) lit += paint * uBeam * vec3(0.12, 0.10, 0.07) * exp(-max(over, 0.0) / 24.0) * (1.0 - pane) * (1.0 - uNight) * (1.0 - uStorm);
    #ifdef COURTYARD
    if (!roof && vDist < 320.) {
      vec2 yard = surrounding(vPos.xz + n.xz*3.);
      float low = exp(-max(over,0.)*.115)*(1.-smoothstep(180.,320.,vDist));
      lit *= 1.-low*dot(yard,vec2(.46,.30));
      lit *= 1.-.35*porchShadow(vPos);
      lit += paint*lampLight(vPos,n,uNight)*.42;
      lit += low * paint * uBeam * (vec3(.16,.115,.077)*yard.r + vec3(.07,.17,.043)*yard.g)
        * (1.-pane)*(1.-uNight)*(1.-uStorm);
    }
    #endif
    // Street lamps wash the lowest floors.
    if (!roof) lit += paint * vec3(0.55, 0.36, 0.19) * uNight * exp(-max(over, 0.0) / 7.0) * (1.0 - pane);
    // Floodlights on the crowns of some tall towers.
    if (!roof && tall > 90.0 && pick > 0.5) lit += mix(vec3(1.0, 0.84, 0.62), vec3(0.80, 0.88, 1.0), step(0.8, pick)) * (0.25 + paint) * uNight * 0.55 * smoothstep(tall - 16.0, tall, vWall.y);
    // A landmark whose whole frame is lit after dark, in the same light as its detailed version.
    if (facade > 6.5) lit = mix(lit, paint * vec3(0.98, 1.0, 1.03) * (roof ? 0.36 : 0.58 + 0.34 * abs(n.x * 0.8 + n.z * 0.6)) * (0.86 + 0.24 * exp(-max(over, 0.0) / 16.0)), uNight);
    else if (facade > 5.5) lit = mix(lit, mix(paint, vec3(1.0, 0.76, 0.46), 0.42) * (0.78 + 0.37 * abs(n.x * 0.8 + n.z * 0.6)), uNight);
    gl_FragColor = vec4(haze(lit, vDist, vPos) + lamps * (1.0 - smoothstep(uFar * 0.5, uFar * 1.6, vDist)), uShow);
  }
`;

export const flatVertex = /* glsl */ `
  varying vec3 vPos; varying float vDist;
  void main() {
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

// Far water mirrors the sky near the horizon when it is seen from low down, and shows its own color from above. The sea and the rivers painted on the ground share this, so they match.
const water = /* glsl */ `
  vec3 mirrored(vec3 c, vec3 at, float far) {
    float low = 1.0 - clamp(normalize(cameraPosition - at).y, 0.0, 1.0);
    return mix(c, airAt(normalize(at - cameraPosition)), smoothstep(150.0, 2200.0, far) * 0.55 * low * low * low * low);
  }
`;

/** Sand in its own color, with the light and dark of the photo: footpaths, shade and the wet edge. */
const sand = /* glsl */ `
  vec3 sandy(vec3 color, vec3 real) { return color * clamp(0.62 + 0.6 * dot(real, vec3(0.3, 0.5, 0.2)), 0.7, 1.04); }
`;

/** Rain on the ground as seen from farther off: everything a little darker, and streets most, with the sky on them when they are seen from low down. A steep one sheds the water, so it shines less. */
const rained = /* glsl */ `
  vec3 rained(vec3 c, float street, float up, vec3 at, float far) {
    float rain = uStorm * (1.0 - uSnow);
    if (rain < 0.01) return c;
    float low = 1.0 - clamp(normalize(cameraPosition - at).y, 0.0, 1.0);
    c *= 1.0 - rain * mix(0.2, 0.34, street);
    return mix(c, uHorizon * 0.8, rain * street * 0.6 * low * low * low * low * low * smoothstep(0.985, 1.0, up));
  }
`;

export const flatFragment = /* glsl */ `
  ${fog}
  ${water}
  ${photo}
  #ifdef LEVEL
  ${sunlight}
  #endif
  uniform float uStorm;
  ${rained}
  uniform vec3 uColor; uniform float uWater; uniform float uLamp; uniform float uTime;
  varying vec3 vPos; varying float vDist;
  #ifdef SHORE
  uniform sampler2D uPaint; uniform float uHalf; uniform vec3 uSandColor;
  #endif
  ${sand}
  void main() {
    #ifdef SUNKEN
    // From the floor of a dry dock, which is below the sea, this layer would hide the sky.
    if (cameraPosition.y < vPos.y) discard;
    #endif
    vec3 c = uColor;
    #ifdef SHORE
    // Where the picture on the hills has a beach. Its edge fades into the empty sea, which is taken out.
    vec4 plain = texture2D(uPaint, vec2(vPos.x, -vPos.z) / (2.0 * uHalf) + 0.5);
    float beach = plain.a < 0.1 ? 0.0 : 1.0 - smoothstep(0.05, 0.15, distance(plain.rgb / plain.a, uSandColor));
    #endif
    if (uWater > 0.5) {
      float w = sin(vPos.x * 0.055 + uTime * 0.5) * sin(vPos.z * 0.11 - uTime * 0.7) + 0.6 * sin(vPos.x * 0.021 - vPos.z * 0.05 + uTime * 0.35);
      float fade = 1.0 - smoothstep(300.0, 1400.0, vDist);
      c += vec3(0.32, 0.33, 0.32) * smoothstep(0.75, 1.5, w) * 0.4 * fade;
      c = mirrored(c * uGround, vPos, vDist);
    }
    #ifdef PHOTO
    if (uWater < 0.5) {
      float seen = uPhoto * (1.0 - smoothstep(0.89 * uWidth.z, 0.992 * uWidth.z, max(abs(vPos.x), abs(vPos.z))));
      vec3 real = fromAbove(vPos.xz);
      // Fine grain up close, where the photo runs out of detail.
      float grain = fract(sin(dot(floor(vPos.xz * 2.5), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      real *= 1.0 + 0.07 * grain * (1.0 - smoothstep(150.0, 420.0, vDist));
      #ifdef SAND
      real = sandy(uColor, real);
      #endif
      float worn = uColor.g > uColor.r * 1.05 ? 1.0 : uTown;
      #ifdef SHORE
      c = mix(c, uSandColor, beach);
      real = mix(real, sandy(uSandColor, real), beach);
      worn = mix(worn, 1.0, beach);
      #endif
      c = mix(c, real, seen * worn);
    }
    #endif
    if (uWater < 0.5) {
      c = mix(c, vec3(0.90, 0.92, 0.95), uSnow * 0.8);
      #ifdef LEVEL
      // The same shade as on the slopes beside it.
      c = mix(c, vec3(0.13, 0.16, 0.24), uDark * (1.0 - uStorm * 0.8) * (1.0 - reached(vPos, vec3(0.0, 1.0, 0.0))));
      #endif
      c *= uGround;
      c = rained(c, uLamp, 1.0, vPos, vDist);
      c += uLamp * uNight * vec3(0.30, 0.17, 0.07);
    } else {
      // Broad, faint variation, so open ground doesn't look like one sheet of paper.
      c *= 1.0 + 0.045 * sin(vPos.x * 0.021 + 1.3 * sin(vPos.z * 0.013)) * sin(vPos.z * 0.027 + sin(vPos.x * 0.017));
    }
    #ifdef EDGE
    c = mix(c, airAt(normalize(vPos - cameraPosition)), smoothstep(EDGE * 0.68, EDGE * 0.98, max(abs(vPos.x), abs(vPos.z))));
    #endif
    gl_FragColor = vec4(haze(c, vDist, vPos), 1.0);
  }
`;

/** Hills: the photo, or the map's own colors before it arrives, lit by slope and shaded by the buildings on them. */
export const terrainVertex = /* glsl */ `
  varying vec3 vPos; varying vec3 vNormal2; varying float vDist;
  void main() {
    vPos = position; vNormal2 = normal;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const pitMask = /* glsl */ `
  #ifdef PITS
  uniform vec4 uPit[PITS], uPitBox[PIT_BOXES]; uniform int uPitEnd[PIT_BOXES];
  void cutPits(vec2 p) {
    for (int b = 0; b < PIT_BOXES; b++) {
      vec4 box = uPitBox[b];
      if (p.x < box.x || p.y < box.y || p.x > box.z || p.y > box.w) continue;
      bool open = false;
      for (int i = b > 0 ? uPitEnd[b - 1] : 0; i < uPitEnd[b]; i++) {
        vec4 s = uPit[i];
        if ((s.y > p.y) != (s.w > p.y) && p.x < (s.z - s.x) * (p.y - s.y) / (s.w - s.y) + s.x) open = !open;
      }
      if (open) discard;
    }
  }
  #endif`;

export const terrainFragment = /* glsl */ `
  ${fog}
  ${water}
  ${photo}
  ${sunlight}
  #ifdef TUNNELS
  uniform vec4 uEntry[TUNNELS], uExit[TUNNELS];
  #endif
  ${pitMask}
  #ifdef CLOSE
  uniform sampler2D uPaintClose; uniform vec3 uWalkColor;
  #endif
  ${yardLight}
  #ifdef COURTYARD
  uniform float uClock;
  float grain(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.11369,.13787));
    q += dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
  }
  float fleck(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(grain(i),grain(i+vec2(1,0)),f.x),
               mix(grain(i+vec2(0,1)),grain(i+1.),f.x),f.y);
  }
  #endif
  uniform sampler2D uPaint; uniform vec3 uWaterColor; uniform vec3 uRoadColor; uniform float uHalf; uniform float uStorm;
  ${rained}
  varying vec3 vPos; varying vec3 vNormal2; varying float vDist;
  #ifdef ROCK
  uniform vec3 uRock;
  #endif
  #ifdef SAND
  uniform vec3 uSandColor;
  ${sand}
  #endif
  #ifdef CLIFFS
  float dots(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(dots(i), dots(i + vec2(1.0, 0.0)), f.x), mix(dots(i + vec2(0.0, 1.0)), dots(i + vec2(1.0, 1.0)), f.x), f.y); }
  float rough(vec2 p) { return soft(p) * 0.5 + soft(p * 2.1 + 5.0) * 0.27 + soft(p * 4.3 + 11.0) * 0.15 + soft(p * 8.9 + 17.0) * 0.08; }
  /** Granite seen from the side, at a spot along the wall and up it: broad stains, streaks that water left, and ledges. */
  float granite(vec2 p, float d) {
    // Bent a little everywhere, so no line is ever straight.
    vec2 q = p + 26.0 * (vec2(rough(p / 90.0), rough(p / 90.0 + 40.0)) - 0.5);
    float broad = rough(q / vec2(150.0, 230.0)), streak = rough(q / vec2(17.0, 330.0) + 31.0), slab = rough(q / vec2(60.0, 38.0) + 3.0);
    float near = 1.0 - smoothstep(500.0, 2600.0, d), fine = rough(q / vec2(5.0, 11.0)) - 0.5;
    return 0.66 + 0.56 * broad - 0.30 * smoothstep(0.52, 0.72, streak) * smoothstep(0.35, 0.6, broad) + 0.26 * (slab - 0.5) + 0.34 * fine * near;
  }
  #endif
  void main() {
    #ifdef LEVEL
    // The flat layers show here, which are sharper than this picture.
    if (vPos.y < 0.03) discard;
    #endif
    #ifdef TUNNELS
    for (int i = 0; i < TUNNELS; i++) {
      vec4 a = uEntry[i], b = uExit[i];
      vec2 axis = b.xy - a.xy, p = vPos.xz - a.xy;
      float len = length(axis), t = dot(p, axis) / (len * len);
      float height = vPos.y - mix(a.z, b.z, t);
      if (t * len > -b.w && (t - 1.0) * len < b.w &&
          abs(dot(p, vec2(axis.y, -axis.x))) < a.w * len && height > -1.0 && height < CLEARANCE) discard;
    }
    #endif
    #ifdef PITS
    cutPits(vPos.xz);
    #endif
    #ifdef TILED
    vec4 plain = texture2D(uPaint, onTile(vPos.xz));
    #else
    vec4 plain = texture2D(uPaint, vec2(vPos.x, -vPos.z) / (2.0 * uHalf) + 0.5);
    #endif
    #ifdef CLOSE
    // The middle of the city has a sharper picture of its own.
    if (max(abs(vPos.x), abs(vPos.z)) < CLOSE - 2.0) plain = texture2D(uPaintClose, vec2(vPos.x, -vPos.z) / (2.0 * CLOSE) + 0.5);
    #endif
    if (plain.a < 0.5) discard;
    #ifdef SAND
    // Along the shore the picture fades into the empty sea, which darkens it, so that part is taken out first. See paintFlat.
    plain.rgb /= plain.a;
    #endif
    vec3 n = normalize(vNormal2), c = plain.rgb;
    vec3 real = fromAbove(vPos.xz);
    float grain = fract(sin(dot(floor(vPos.xz * 2.5), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    #ifdef SAND
    // Beaches are painted in one color too. Wet sand in a photo can look as green as a lawn, so it keeps only the light and dark.
    float beach = 1.0 - smoothstep(0.05, 0.15, distance(plain.rgb, uSandColor));
    real = mix(real, sandy(uSandColor, real), beach);
    #endif
    #ifndef CLIFFS
    real *= 1.0 + 0.07 * grain * (1.0 - smoothstep(150.0, 420.0, vDist));
    #else
    float wild = 1.0;
    #ifndef COUNTRY
    // In a city, only what is green in the photo.
    wild = smoothstep(0.98, 1.12, real.g / max(max(real.r, real.b), 0.001));
    #endif
    #ifdef ROCK
    // Snow is smooth, and stays on walls where the photo shows it.
    float white = smoothstep(0.34, 0.62, min(real.r, real.g));
    // Sunlit snow keeps some room below pure white, so its shape shows.
    real *= 1.0 - 0.13 * white;
    vec3 snowy = real;
    wild = 1.0 - 0.85 * white;
    #endif
    #ifdef SAND
    // No grass grows on a beach.
    wild *= 1.0 - beach;
    #endif
    // Blades and clumps of grass, close up.
    real *= 1.0 + wild * (0.55 * (rough(vPos.xz * 3.0) - 0.5) + 0.3 * (rough(vPos.xz * 0.7) - 0.5)) * (1.0 - smoothstep(20.0, 160.0, vDist));
    // A photo from above is only a smear on a wall, so steep rock is drawn, in the color the photo has around it.
    float steep = n.y;
    #ifndef COUNTRY
    // City ground is coarser, so the foot of a rock face is broken up, or it would follow the triangles.
    steep += 0.34 * (rough(vPos.xz / 14.0) - 0.5);
    #endif
    float wall = 1.0 - smoothstep(0.42, 0.66, steep);
    #ifdef SAND
    // The ground drops steeply into the sea, and that edge of a beach is sand, not rock.
    wall *= 1.0 - beach;
    #endif
    // Brush, stones and grass, where the photo runs out of detail.
    real *= 1.0 + wild * (0.42 * (rough(vPos.xz / 3.5) - 0.5) + 0.34 * (rough(vPos.xz / 16.0 + 9.0) - 0.5)) * (1.0 - smoothstep(700.0, 3200.0, vDist));
    if (wall > 0.0) {
      vec3 around = texture2D(uPhotoFar, vec2(vPos.x, -vPos.z) / (2.0 * uWidth.z) + 0.5, 4.0).rgb;
      vec2 side = abs(n.xz) / max(0.001, abs(n.x) + abs(n.z));
      float rock = granite(vPos.zy, vDist) * side.x + granite(vPos.xy, vDist) * side.y;
      #ifdef ROCK
      real = mix(real, mix(mix(uRock, real, 0.45) * rock, snowy * (0.86 + 0.14 * rock), white), wall * 0.9);
      #else
      real = mix(real, mix(vec3(0.74, 0.71, 0.66), around, 0.3) * rock, wall * 0.9);
      #endif
    }
    #endif
    // Rivers and lakes are painted in one color, which tells them apart. A photo of one is often murky, so it keeps only some of it.
    float dry = smoothstep(0.02, 0.07, distance(plain.rgb, uWaterColor));
    #ifdef CLIFFS
    // Water on a wall is a waterfall, which is drawn on its own.
    dry = max(dry, wall);
    #endif
    float town = mix(uTown, 1.0, dry * smoothstep(uOpen, uOpen + 60.0, vPos.y));
    #ifdef CLOSE
    // Asphalt and sidewalks keep their own color, or shade and parked cars in the photo hide where one ends.
    town *= 1.0 - 0.6 * (1.0 - smoothstep(0.02, 0.07, min(distance(plain.rgb, uRoadColor), distance(plain.rgb, uWalkColor))));
    #endif
    c = mix(c, mix(mix(real, uWaterColor, 0.6), real, dry), uPhoto * mix(town, 0.4 + 0.6 * town, max(1.0 - dry, smoothstep(1.02, 1.12, plain.g / max(plain.r, 0.001)))));
    // Snow settles on land.
    #ifdef FESTIVE
    // Plowed streets show through, yards and lawns keep a trace of what lies under the snow, and drifts give it some shape.
    float plowed = 1.0 - smoothstep(0.015, 0.06, distance(plain.rgb, uRoadColor)), under = dot(c, vec3(0.3, 0.59, 0.11));
    float drift = sin(vPos.x * 0.083 + 2.0 * sin(vPos.z * 0.041)) * sin(vPos.z * 0.071 + sin(vPos.x * 0.053)) * 0.5 + 0.5;
    vec3 white2 = vec3(0.90, 0.925, 0.965) * (0.93 + 0.07 * drift) * mix(0.86, 1.02, smoothstep(0.12, 0.6, under));
    c = mix(c, mix(white2, vec3(0.36, 0.37, 0.40), plowed * 0.72), uSnow * 0.93 * dry);
    #else
    c = mix(c, vec3(0.90, 0.92, 0.95), uSnow * 0.8 * dry);
    #endif
    // Slopes that face the sun are brighter, which is what makes a hill look like one.
    float facing = dot(n, uSun) / uSun.y;
    c *= mix(1.0, clamp(facing, 0.45, 1.4), 0.55 * (1.0 - uStorm * 0.6));
    c = mix(c, vec3(0.13, 0.16, 0.24), uDark * (1.0 - uStorm * 0.8) * (1.0 - reached(vPos, n))) * uGround;
    float street = 1.0 - smoothstep(0.015, 0.05, distance(plain.rgb, uRoadColor));
    c = mix(mirrored(c, vPos, vDist), rained(c, street, n.y, vPos, vDist), dry);
    #ifdef COURTYARD
    if (vDist < 650.) {
      vec2 p = vPos.xz, cover = surrounding(p);
      float nearGround = 1.-smoothstep(320.,650.,vDist);
      float lawn = smoothstep(.012,.105,plain.g-plain.r);
      float variation = (fleck(p*.18)-.5)*.29+(fleck(p*1.3)-.5)*.16+(fleck(p*.04)-.5)*.25;
      vec3 soil = mix(vec3(1.),vec3(1.14,.93,.90),lawn);
      c *= mix(vec3(1.),soil*(1.+variation*(.49+.51*lawn)),nearGround*dry*(1.-street)*(1.-uSnow));
      // Unraised frontage paving, including gaps between mapped sidewalks and gates.
      if(vDist<80. && lawn<.25 && dry>.9 && street<.2) {
        vec2 block = mat2(.8,-.6,.6,.8)*p/vec2(.47,.27);
        block.x+=mod(floor(block.y),2.)*.5;
        vec2 rim=abs(fract(block)-.5);
        float aa=max(fwidth(block.x),fwidth(block.y));
        float seam=smoothstep(.456-min(aa,.15),.51,max(rim.x,rim.y));
        float joint=(1.-smoothstep(.06,.48,aa))*seam;
        float sand=fleck(p*26.)-.5;
        float light=1.-smoothstep(24.,80.,vDist);
        c*=1.+light*(.12*sand+.19*(fleck(floor(block)*2.)-.5)-.29*joint-.035)*(1.-uSnow);
      }
      c *= 1.-nearGround*dry*dot(cover,vec2(.59,.42));
      if(vDist<105.) {
        c *= 1.-vec3(.37,.34,.28)*porchShadow(vPos);
        c += lampLight(vPos,n,uNight)*dry*.33;
      }
      if (dry < 1.) {
        vec3 ray = normalize(vPos-cameraPosition);
        float wave = fleck(p*vec2(.64,3.)+uClock*.31)-.5;
        vec2 dir = ray.xz + vec2(.04,.11)*wave;
        vec2 shore = max(surrounding(p+dir*7.),max(surrounding(p+dir*16.),surrounding(p+dir*28.)));
        vec3 sky = airAt(normalize(vec3(dir.x,abs(ray.y)+wave*.09,dir.y)));
        float fresnel = pow(1.-abs(ray.y),3.);
        vec3 reflection = sky*(1.-dot(shore,vec2(.7,.8)));
        c = mix(c*vec3(.78,1.04,.93),reflection,(1.-dry)*nearGround*(.16+.46*fresnel+.13*wave));
      }
    }
    #endif
    #ifndef COUNTRY
    c += street * uNight * vec3(0.30, 0.17, 0.07);
    #endif
    gl_FragColor = vec4(haze(c, vDist, vPos), 1.0);
  }
`;

/** The country beyond a mountain map's edge, seen only from far away. */
export const beyondFragment = /* glsl */ `
  ${fog}
  uniform sampler2D uBeyond; uniform float uSeen; uniform vec3 uWild; uniform float uHalf; uniform float uStorm;
  varying vec3 vPos; varying vec3 vNormal2; varying float vDist;
  void main() {
    #ifdef SHORE
    if (vPos.y < SHORE) discard;
    #endif
    vec3 c = mix(uWild, texture2D(uBeyond, vec2(vPos.x, -vPos.z) / (2.0 * uHalf) + 0.5).rgb, uSeen);
    c = mix(c, vec3(0.90, 0.92, 0.95), uSnow * 0.8);
    c *= mix(1.0, clamp(dot(normalize(vNormal2), uSun) / uSun.y, 0.45, 1.4), 0.55 * (1.0 - uStorm * 0.6)) * uGround;
    #ifdef EDGE
    // In clear air the far edge would show, so it fades into the sky.
    c = mix(c, airAt(normalize(vPos - cameraPosition)), smoothstep(EDGE * 0.68, EDGE * 0.98, max(abs(vPos.x), abs(vPos.z))));
    #endif
    gl_FragColor = vec4(haze(c, vDist, vPos), 1.0);
  }
`;

export const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

export const skyFragment = /* glsl */ `
  ${day}
  uniform vec3 uSky; uniform vec3 uMid; uniform vec3 uHorizon; uniform float uStorm;
  ${horizon}
  ${dome}
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float up = d.y;
    vec3 c = mix(uHorizon, mix(uMid, uHorizon * 0.88, uStorm), smoothstep(-0.01, 0.12, up));
    c = mix(c, mix(uSky, uHorizon * 0.68, uStorm), smoothstep(0.08, 0.4, up));
    vec3 gradient = c;
    float sun = clamp(dot(d, uDisc), 0.0, 1.0);
    c += uGlare * (pow(sun, 60.0) * 0.35 + pow(sun, 6.0) * 0.12) * (1.0 - uStorm);
    // The moon, and stars that thin out toward the city's glow.
    float dusk = smoothstep(0.6, 1.0, uNight) * (1.0 - uStorm);
    vec3 stars = vec3(0.0);
    if (dusk > 0.0) {
      vec3 at = vDir * 170.0, cell = floor(at);
      float star = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      stars = vec3(0.85, 0.9, 1.0) * step(0.9965, star) * (star - 0.9965) * 285.0 * (1.0 - smoothstep(0.1, 0.45, length(fract(at) - 0.5))) * smoothstep(0.05, 0.4, up) * dusk;
      c += stars;
      c = mix(c, vec3(0.93, 0.94, 0.90), smoothstep(0.99972, 0.9998, sun) * dusk);
    }
    if (uAir > 0.) {
      vec3 air = mix(airAt(d), drawnSky(d, gradient, stars, sun, dusk), smoothstep(.0, .055, up));
      c = mix(c, air, uAir);
    }
    // A little noise hides the bands a slow gradient would show.
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
    gl_FragColor = vec4(c, 1.0);
  }
`;

/** Round soft lights: cars and ballpark floodlights. */
export const lightVertex = /* glsl */ `
  attribute vec3 aColor; attribute float aSize;
  uniform float uScale; uniform float uFade;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vColor = aColor * (1.0 - smoothstep(uFade * 0.25, uFade, -mv.z));
    gl_PointSize = clamp(aSize * uScale / -mv.z, 1.5, 260.0);
    gl_Position = projectionMatrix * mv;
  }
`;

export const lightFragment = /* glsl */ `
  uniform float uLevel;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = pow(max(0.0, 1.0 - d), 2.2);
    gl_FragColor = vec4(vColor * uLevel, a * uLevel);
  }
`;

/** Rain or snow in a box around the view. */
export const fallVertex = /* glsl */ `
  attribute float aEnd;
  uniform float uTime; uniform float uSpeed; uniform float uLength; uniform float uDrift; uniform float uScale;
  void main() {
    vec3 p = position;
    p.y = mod(p.y - uTime * uSpeed, 320.0);
    p.x += sin(uTime * 0.6 + position.z) * uDrift - p.y * 0.12 + aEnd * uLength * 0.12;
    p.y += aEnd * uLength;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(2.0 * uScale / -mv.z, 1.5, 6.0);
    gl_Position = projectionMatrix * mv;
  }
`;

export const fallFragment = /* glsl */ `
  uniform float uLevel; uniform float uRound;
  void main() {
    if (uRound > 0.5 && length(gl_PointCoord - 0.5) > 0.5) discard;
    gl_FragColor = vec4(0.88, 0.93, 1.0, uLevel);
  }
`;

/** Every building flattened onto the ground along the sun's direction. */
export const shadowVertex = /* glsl */ `
  uniform vec3 uSun;
  varying float vDist;
  void main() {
    vec3 p = position;
    p.xz -= uSun.xz / uSun.y * p.y;
    p.y = 0.0;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

/**
 * A tree: where it stands, how tall it is with 100 added for each step down the list in tree-shapes.mjs, and a number that varies its shape and color.
 * From far away every tree shares one simple crown, which shaped pulls into its outline, so a street of mixed trees is still drawn in one go.
 */
const tree = /* glsl */ `
  attribute vec4 aTree;
  attribute float aLeaf;
  attribute vec3 aGround; // the ground's height there, and its slope east and south
  uniform float uGrown;
  float shapeOf() { return floor(aTree.z / 100.0); }
  // The same seed picks a ponderosa, cedar, fir or young fir in every draw.
  float coniferForm() {
    #ifdef CONIFERS
    if (shapeOf() != 0.0) return -1.0;
    #else
    if (shapeOf() != 2.0) return -1.0;
    #endif
    return floor(fract(aTree.w * 19.0) * 4.0);
  }
  // Move a whole whorl by its attachment, not each needle by its height.
  vec3 whorl(vec3 p, float root, float form) {
    float t = clamp((root - 0.12) / 0.88, 0.0, 1.0);
    float lift = (fract(aTree.w * 31.3) - 0.5) * 0.08;
    if (form == 0.0) {
      lift += 0.30 + 0.31 * t;
      p.xz *= 0.79 + t * (1.85 + 0.6 * t);
    } else if (form == 1.0) {
      lift += 0.025;
      p.xz *= 0.77 + 0.12 * t;
    } else if (form == 2.0) {
      lift += 0.12;
    } else {
      lift = -0.087 + 0.32 * lift;
      p.xz *= 1.11 - 0.16 * t;
    }
    p.y = clamp(p.y + lift * (1.0 - root), 0.01, 1.0);
    return p;
  }
  vec3 shaped(vec3 p) {
    float shape = shapeOf(), up = clamp((p.y - 0.25) / 0.74, 0.02, 1.0);
    // A named cone in a mixed street shares the distant round mesh. The usual
    // conifer already has its own much smaller mesh and needs no conversion.
    if (shape == 2.0) {
      if (aLeaf < 0.5) return vec3(p.x * 0.72, p.y * 1.25, p.z * 0.72);
      return vec3(p.x, 0.1 + 0.9 * up, p.z) * vec2(min(0.95, 0.27 * sqrt((1.0 - up) / up)), 1.0).xyx;
    }
    if (shape < 1.5 || p.y < 0.24) return p;
    if (shape < 3.5) return vec3(p.x * 0.72, 0.86 + (p.y - 0.62) * 0.3, p.z * 0.72);
    if (shape < 4.5) return vec3(p.x * 0.3, 0.06 + 0.94 * up, p.z * 0.3);
    if (shape < 5.5) return vec3(p.x * 0.64, 0.26 + 0.74 * up, p.z * 0.64);
    if (shape < 6.5) return vec3(p.x * 1.12, 0.38 + 0.62 * up, p.z * 1.12);
    if (shape < 7.5) return vec3(p.x * 0.78, 0.17 + 0.83 * up, p.z * 0.78);
    if (shape < 8.5) return vec3(p.x * 1.3, 0.6 + 0.4 * up, p.z * 1.3);
    if (shape < 9.5) return vec3(p.x * 0.85, 0.54 + 0.46 * up, p.z * 0.85);
    if (shape < 10.5) return vec3(p.x, 0.26 + 0.73 * up, p.z);
    if (shape > 14.5) return vec3(p.x * 1.35, 0.44 + 0.46 * up, p.z * 1.35);
    if (aLeaf < 0.5) return vec3(p.x, shape < 11.5 ? 0.74 : shape < 12.5 ? 0.91 : 0.6, p.z);
    if (shape < 11.5) return vec3(p.x * 2.65, 0.58 + 0.42 * up * up, p.z * 2.65);
    if (shape < 12.5) return vec3(p.x * 1.12, 0.76 + 0.24 * up * up, p.z * 1.12);
    if (shape < 13.5) return vec3(p.x * 2.0, 0.26 + 0.74 * up, p.z * 2.0);
    return vec3(p.x * 2.38, 0.23 + 0.77 * up * up, p.z * 2.38);
  }
  vec3 stand(vec3 p, out mat2 turn) {
    float a = aTree.w * 43.0, wide = 0.85 + 0.4 * fract(aTree.w * 17.3);
    turn = mat2(cos(a), sin(a), -sin(a), cos(a));
    if (coniferForm() >= 0.0) p.x += (fract(aTree.w * 7.1) - 0.5) * 0.09 * p.y;
    p.xz = turn * p.xz * wide;
    if (shapeOf() == 13.0 && p.y < 0.01) p.y += dot(aGround.yz, p.xz);
    return p * (aTree.z - 100.0 * shapeOf()) * uGrown + vec3(aTree.x, aGround.x, aTree.y);
  }
`;

export const treeTop = /* glsl */ `
  ${tree}
  uniform vec4 uWalker;
  flat varying float vTwigs;
  flat varying float vForm;
  varying vec3 vPos; varying vec3 vNormal2; varying float vDist; varying float vLeaf; varying float vUp; varying float vSeed; varying float vShape;
  void plant(vec3 p, vec3 offset, vec3 direction, float leaf) {
    mat2 turn;
    vPos = stand(p, turn);
    vPos += vec3(turn * offset.xz, offset.y).xzy * uGrown;
    vTwigs = uWalker.w > 0.0 ? smoothstep(0.0, min(14.0, uWalker.w * 0.22), uWalker.w - distance(uWalker.xyz, vec3(aTree.x, aGround.x, aTree.y))) : 0.0;
    vNormal2 = direction; vNormal2.xz = turn * direction.xz;
    vLeaf = leaf; vUp = p.y; vShape = shapeOf(); vSeed = fract(aTree.w * 91.7); vForm = coniferForm();
    vec4 mv = modelViewMatrix * vec4(vPos, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const treeVertex = /* glsl */ `
  ${treeTop}
  uniform float uSimple;
  varying float vSpray;
  void main() {
    vec3 p = uSimple > 0.5 ? shaped(position) : position;
    float form = coniferForm();
    vSpray = 0.0;
    if (form >= 0.0 && aLeaf > 0.5) {
      vSpray = smoothstep(0.16, 0.27, length(p.xz) / max(0.14, 1.0 - p.y));
      p = whorl(p, p.y, form);
    }
    plant(p, vec3(0.0), normal, aLeaf);
  }
`;

export const treeLight = /* glsl */ `
  ${fog}
  ${sunlight}
  flat varying float vTwigs;
  flat varying float vForm;
  float treeGrain() { return fract(52.982 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))); }
  bool twigsHere() { return vTwigs > 0.0 && treeGrain() < vTwigs; }
  uniform float uStorm; uniform float uBloom;
  #ifdef TWIGS
  float flowering = 0.0; // how much of this spray is in flower, which leaves.ts sets first
  #endif
  #ifdef FESTIVE
  uniform float uFestive; uniform float uTime; uniform vec3 uMiddle;
  #endif
  varying vec3 vPos; varying vec3 vNormal2; varying float vDist; varying float vLeaf; varying float vUp; varying float vSeed; varying float vShape;
  #ifndef TWIGS
  varying float vSpray;
  #endif
  bool is(float shape) { return abs(vShape - shape) < 0.5; }
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  vec3 treeColor(vec3 tint, float through, vec3 n) {
    vec3 eye = normalize(cameraPosition - vPos);
    bool needles = vForm >= 0.0;
    vec3 scale = needles ? vec3(1.7, 3.8, 1.7) : vec3(1.5);
    if (vForm == 0.0 && vLeaf < 0.5) scale = vec3(5.2, 2.1, 5.2);
    float close = 1.0 - smoothstep(350.0, 1100.0, vDist), clump = noise(vPos * scale);
    // A cherry in flower. The flowers sit in small sprays with gaps between them, so the sky and the branches show through.
    #ifdef TWIGS
    float bloom = flowering;
    #else
    float bloom = vShape > 14.5 ? uBloom : 0.0;
    #endif
    float spray = bloom > 0.0 ? noise(vPos * 2.1 + 3.0) * 0.55 + noise(vPos * 5.3) * 0.45 : 0.0;
    // Leaves end raggedly, so the outline never looks like a ball.
    #ifndef TWIGS
    if (vLeaf > 0.5 && !is(3.0) && close > 0.0) {
      float edge = abs(dot(n, eye)), cut = 0.42 + 1.5 * edge;
      if (needles) {
        // The normal points up at the spire. Measure the edge across the
        // trunk instead, so the sky breaks through the sides, not the centre.
        float side = abs(dot(n.xz, eye.xz)) / max(0.01, length(n.xz));
        cut = 0.06 + 0.88 * side + 0.93 * (clump - 0.5) - 0.17 * vSpray + 0.42 * abs(eye.y);
        cut -= 0.16 * smoothstep(0.71, 0.98, vUp);
        if (vForm == 0.0) cut -= 0.08;
      }
      cut += 1.0 - close;
      // Noise never passes 1, so most of a crown needs no look at it.
      if (cut < 1.0 && noise(vPos * (needles ? vec3(4.6, 8.4, 4.6) : vec3(2.6)) + 7.0) > cut) discard;
    }
    // For someone standing beside it, each spray breaks up into single flowers.
    float foot = bloom > 0.0 ? bloom * (1.0 - smoothstep(18.0, 70.0, vDist)) : 0.0;
    if (vLeaf > 0.5 && (spray < 0.43 * close * bloom || (foot > 0.0 && noise(vPos * 17.0) + spray * 0.5 < 0.72 * foot))) discard;
    #endif
    vec3 green = mix(vec3(0.22, 0.28, 0.15), vec3(0.34, 0.37, 0.21), vSeed);
    vec3 bark = vec3(0.34, 0.29, 0.24);
    if (needles) {
      if (is(2.0)) green *= vec3(0.72, 0.84, 0.92);
      green *= mix(vec3(0.89, 0.94, 1.02), vec3(1.12, 1.06, 0.97), vSeed);
      if (vForm == 0.0) {
        bark = vec3(0.52, 0.31, 0.18) * (0.66 + 0.44 * smoothstep(0.01, 0.08, abs(clump - 0.5)));
      } else if (vForm == 1.0) bark = vec3(0.45, 0.265, 0.17);
      #ifndef TWIGS
      green *= (vForm == 0.0 ? 0.89 : vForm == 2.0 ? 0.82 : 0.77) + 0.32 * vSpray;
      #endif
    } else if (is(3.0)) { green *= vec3(1.02, 1.08, 0.88); bark = vec3(0.45, 0.40, 0.33); }
    else if (is(4.0)) green *= vec3(0.70, 0.82, 0.80);
    else if (is(5.0)) { green *= vec3(1.22, 1.20, 1.02); bark = mix(vec3(0.80, 0.79, 0.75), vec3(0.20, 0.19, 0.18), close * step(0.70, noise(vPos * vec3(2.0, 9.0, 2.0)))); }
    else if (is(6.0)) { green *= vec3(1.20, 1.16, 0.96); bark = mix(vec3(0.66, 0.64, 0.52), vec3(0.42, 0.40, 0.31), close * smoothstep(0.45, 0.6, noise(vPos * vec3(5.0, 3.0, 5.0)))); }
    else if (is(7.0)) green *= vec3(0.74, 0.92, 0.72);
    else if (is(8.0)) green *= vec3(1.20, 1.28, 0.88);
    else if (is(9.0)) { green = mix(green, vec3(0.37, 0.42, 0.34), 0.75); bark = vec3(0.70, 0.64, 0.56); }
    else if (is(10.0)) green = mix(vec3(0.27, 0.12, 0.14), vec3(0.36, 0.16, 0.18), vSeed);
    else if (is(11.0)) green *= vec3(1.09, 1.23, 0.89);
    else if (is(12.0)) { green *= vec3(0.56, 0.72, 0.69); bark = vec3(0.42, 0.29, 0.22); }
    else if (is(13.0)) { green *= vec3(0.78, 0.99, 0.78); bark = vec3(0.49, 0.44, 0.38); }
    else if (is(14.0)) green *= vec3(0.76, 0.85, 0.73);
    else if (vShape > 14.5) {
      bark = vec3(0.20, 0.16, 0.15);
      #ifdef TWIGS
      bark *= 1.6; // the picture of the bark has its own dark cracks
      #endif
    }
    vec3 c = (vLeaf > 0.5 ? green * (1.0 + close * (clump - 0.5) * 0.75) : bark) * tint;
    #ifdef COURTYARD
    if (vLeaf > .5) {
      float tip = smoothstep(.38,.99,vUp);
      c *= mix(vec3(.65,.78,.76),vec3(1.21,1.16,.97),tip);
      c *= mix(vec3(.89,1.,1.07),vec3(1.13,1.02,.83),vSeed);
      c += vec3(.12,.12,.033)*tip*max(dot(normalize(vNormal2),uSun),0.)*clump;
    }
    #endif
    if (bloom > 0.0 && vLeaf > 0.5) {
      // Kanzan is pink, and the others are nearly white. Buds and shade between the flowers are deeper than the petals.
      bool pink = is(16.0);
      vec3 petal = pink ? mix(vec3(0.95, 0.36, 0.55), vec3(0.98, 0.47, 0.64), vSeed) : mix(vec3(0.95, 0.84, 0.88), vec3(1.02, 0.95, 0.96), vSeed);
      petal *= 1.0 + close * (clump - 0.5) * 0.3;
      petal = mix(petal * (pink ? vec3(0.66, 0.50, 0.54) : vec3(0.78, 0.69, 0.73)), petal, smoothstep(0.40, 0.66, spray));
      #ifdef TWIGS
      petal *= tint;
      #else
      float near = 1.0 - smoothstep(60.0, 260.0, vDist);
      petal *= 1.0 + near * (noise(vPos * 13.0) - 0.5) * 0.5;
      petal = mix(petal, vec3(0.50, 0.24, 0.27), near * step(pink ? 0.80 : 0.86, noise(vPos * 9.0 + 5.0)) * 0.6);
      #endif
      c = mix(c, petal, bloom);
    }
    c = mix(c, vec3(0.93, 0.95, 0.98), uSnow * smoothstep(-0.1, 0.6, n.y + (clump - 0.5) * 0.6) * 0.85);
    float sun = (max(dot(n, uSun) * 0.75 + 0.25, 0.0) + through) * (1.0 - uStorm * 0.75) * reached(vPos, n);
    c *= uShade * mix(vec3(0.50, 0.54, 0.62), vec3(0.64, 0.68, 0.75), 0.5 + 0.5 * n.y) + uBeam * sun * 0.72;
    c *= mix(0.62, 1.05, smoothstep(0.25, 0.85, vUp));
    #ifdef FESTIVE
    // Christmas lights: every tree around the middle of town is wrapped, and most others. A tree has one color, and some have all of them.
    if (uFestive > 0.01 && vLeaf > 0.5) {
      float pick = fract(vSeed * 13.7), hue = fract(vSeed * 47.3); bool town = distance(vPos.xz, uMiddle.xy) < uMiddle.z;
      if (pick < (town ? 0.97 : 0.66)) {
        vec3 q = vPos * 2.3, cell = floor(q), off = (fract(q) - 0.5 - 0.5 * (vec3(hash(cell), hash(cell + 7.0), hash(cell + 13.0)) - 0.5)) / 2.3;
        off -= n * dot(off, n);
        float px = max(length(dFdx(vPos)), length(dFdy(vPos))), near = 1.0 - smoothstep(0.10, 0.42, px), d = length(off), one = hash(cell + 3.0);
        float which = hue < 0.10 ? floor(one * 6.0) : hue < 0.36 ? 0.0 : hue < 0.62 ? 1.0 : hue < 0.76 ? 2.0 : hue < 0.86 ? 3.0 : hue < 0.95 ? 4.0 : 5.0;
        vec3 light = which < 0.5 ? vec3(1.0, 0.13, 0.10) : which < 1.5 ? vec3(1.0, 0.66, 0.26) : which < 2.5 ? vec3(0.88, 0.93, 1.0) : which < 3.5 ? vec3(0.16, 0.38, 1.0) : which < 4.5 ? vec3(0.10, 0.86, 0.34) : vec3(0.72, 0.26, 1.0);
        // Real bulbs beside someone, and larger ones from the air, where they would be too small to see.
        float tight = mix(2600.0, 260.0, smoothstep(4.0, 95.0, vDist)), bulb = exp(-d * d * tight) * 2.4 + exp(-d * d * tight * 0.17) * 0.8, blink = 0.82 + 0.18 * sin(uTime * (1.0 + 2.0 * one) + one * 40.0);
        // From afar the bulbs melt into a glow that is brightest where the crown faces the eye and thin at its edge.
        float body = 0.46 + 0.42 * clump, dim = mix(0.62, 1.0, exp(-vDist / 1500.0));
        c = mix(c, c * 0.45 + light * 0.09, uFestive) + light * uFestive * mix(body * dim, bulb * blink, near);
        c += vec3(0.8) * uFestive * near * exp(-d * d * tight * 5.0);
      }
    }
    #endif
    return haze(c, vDist, vPos);
  }
`;

export const treeFragment = /* glsl */ `
  ${treeLight}
  void main() {
    if (twigsHere()) discard;
    gl_FragColor = vec4(treeColor(vec3(1.0), 0.0, normalize(vNormal2)), 1.0);
  }
`;

export const treeShadowVertex = /* glsl */ `
  ${tree}
  uniform vec3 uSun;
  varying float vDist;
  void main() {
    mat2 turn;
    vec3 p = shaped(position);
    float form = coniferForm();
    if (form >= 0.0 && aLeaf > 0.5) p = whorl(p, p.y, form);
    p = stand(p, turn);
    // Slide along the sunlight until it meets the slope.
    vec2 ray = uSun.xz / uSun.y, off = p.xz - aTree.xy;
    p.xz -= ray * (p.y - aGround.x - dot(aGround.yz, off)) / max(0.3, 1.0 - dot(aGround.yz, ray));
    p.y = aGround.x + dot(aGround.yz, p.xz - aTree.xy) + (aGround.x == 0.0 ? 0.0 : 0.5);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const shadowFragment = /* glsl */ `
  uniform float uStorm; uniform float uFar; uniform float uDark; uniform vec3 uGround;
  varying float vDist;
  void main() { gl_FragColor = vec4(vec3(0.13, 0.16, 0.24) * uGround, uDark * (1.0 - uStorm * 0.8) * (1.0 - smoothstep(uFar * 0.4, uFar, vDist))); }
`;

/** Streets around a person. `aRoad` is how far across, how far from the nearest crossing, half the road's width, and how far along. */
/**
 * Rain on a street up close. A damp film darkens it everywhere. Water stands only where the ground is level or sunken, and mirrors the sky, the buildings around and, after dark, the street lamps. On a slope it runs down in threads and mirrors little.
 * Which ground holds water, and the rings of the drops, are adapted from Jetpack City, scene/ground.ts. Copyright (c) 2026 dannomayernotabot, MIT (see DATA-LICENSE.md).
 */
const wet = /* glsl */ `
  uniform sampler2D uRoofs; uniform vec3 uRoofsAt; uniform float uTime;
  varying vec3 vLie; varying vec3 vWay;
  /** The sky while it rains, in the same colors as skyFragment. */
  vec3 clouds(float up) { return mix(mix(uHorizon, uHorizon * 0.88, smoothstep(-0.01, 0.12, up)), uHorizon * 0.68, smoothstep(0.08, 0.4, up)); }
  float roofAt(vec2 p) { return texture2D(uRoofs, (p - uRoofsAt.xy) / (2.0 * uRoofsAt.z) + 0.5).r; }
  /** What still water mirrors: the sky, and the real outlines of the buildings around, with made-up windows. r is where the light comes from. */
  vec3 around(vec3 at, vec3 r) {
    vec3 c = clouds(r.y);
    vec2 way = r.xz / max(length(r.xz), 0.001);
    float climb = max(r.y, 0.0) / max(length(r.xz), 0.001), far = 3.0, before = 0.0;
    // Follows the light until it meets a building.
    for (int i = 0; i < 10; i++) {
      if (roofAt(at.xz + way * far) > at.y + climb * far) {
        // Finds the wall more exactly, or its windows would lean.
        for (int k = 0; k < 7; k++) { float mid = (before + far) * 0.5; if (roofAt(at.xz + way * mid) > at.y + climb * mid) far = mid; else before = mid; }
        // Most walls run along the street or across it.
        vec2 street = vWay.z > 0.0 ? vWay.xy : vec2(1.0, 0.0), wide = vec2(-street.y, street.x);
        float up = climb * far, side = dot(at.xz + way * far, abs(dot(way, wide)) > 0.3 ? street : wide);
        // Shop windows are wider than the ones above them.
        vec2 pane = up < 4.0 ? vec2(side / 5.2, up / 4.0) : vec2(side / 2.6, up / 3.3), in_ = abs(fract(pane) - 0.5) * (up < 4.0 ? vec2(0.62, 0.85) : vec2(1.0));
        float glass = (1.0 - smoothstep(0.2, 0.34, in_.x)) * (1.0 - smoothstep(0.24, 0.38, in_.y)) * (1.0 - smoothstep(35.0, 90.0, far));
        vec3 lit = up < 4.0 ? vec3(1.0, 0.80, 0.56) : step(0.55, hash(floor(pane) + 7.0)) * vec3(1.0, 0.72, 0.42);
        // By day the air and the water take the color out of a wall, more so higher up and farther away.
        vec3 wall = mix(vec3(0.45, 0.46, 0.48), vec3(0.26, 0.29, 0.33), glass * 0.8) * uShade * 0.8;
        return mix(wall, c, (1.0 - uNight) * (0.22 + 0.4 * smoothstep(0.0, 1.8, climb) + 0.25 * smoothstep(20.0, 120.0, far))) + uNight * glass * lit;
      }
      before = far;
      far *= 1.5;
    }
    return c;
  }
  /** What damp asphalt mirrors: only a blur of the sky, and of a row of houses along the street. */
  vec3 blurred(vec3 r) {
    float climb = max(r.y, 0.0) / max(length(r.xz), 0.001), side = abs(r.x * vWay.y - r.z * vWay.x) / max(length(r.xz), 0.001);
    float house = vWay.z > 0.0 ? 1.0 - smoothstep(0.2, 1.6, climb / max(side, 0.08)) : 0.0;
    return mix(clouds(r.y), vec3(0.42, 0.40, 0.385) * uShade * 0.8 + uNight * vec3(1.0, 0.76, 0.48) * (0.10 + 0.40 * exp(-climb * 4.0)), house * 0.8);
  }
  /** Street lamps in the water: long streaks toward whoever looks, longest where the surface is rough. They stand where build.ts puts them. */
  vec3 lamplight(float across, float along, float half_, vec3 r, float still) {
    vec2 to = vec2(r.x * vWay.x + r.z * vWay.y, r.x * vWay.y - r.z * vWay.x);
    to /= max(length(to), 0.001);
    float apart = half_ >= 5.5 ? 26.0 : 38.0, first = floor((along - 20.0) / apart) + (to.x > 0.0 ? 1.0 : 0.0), climb = r.y / max(length(r.xz), 0.001), sum = 0.0;
    for (int i = 0; i < 4; i++) {
      float n = first + float(i) * (to.x > 0.0 ? 1.0 : -1.0), stands = 20.0 + n * apart;
      if (n < 0.0 || stands > vWay.z) continue;
      vec2 lamp = vec2(stands - along, (mod(n, 2.0) < 0.5 ? half_ : -half_) - across);
      float away = dot(lamp, to);
      if (away < 0.5) continue;
      float beside = (lamp.x * to.y - lamp.y * to.x) / (0.16 + away * mix(0.045, 0.02, still)), rise = (climb - 8.0 / away) / mix(0.55, 0.22, still);
      sum += exp(-beside * beside - rise * rise) / (1.0 + away * 0.012);
    }
    return vec3(1.0, 0.66, 0.32) * sum;
  }
  /** x: how damp it is, y: how much water stands there, z: how much runs down. */
  vec3 rainOn(float across, float along, float half_, float rain) {
    float slope = length(vLie.xy), level = 1.0 - smoothstep(0.018, 0.045, slope);
    // The top of a rise is level too, but nothing gathers there.
    level *= smoothstep(-0.12, 0.0, vLie.z);
    float dips = soft(vPos.xz * 0.17 + 60.0) * 0.72 + soft(vPos.xz * 0.61 + 4.0) * 0.2 + soft(vPos.xz * 2.3) * 0.08;
    // The middle of a street is a little higher than its edges.
    if (uWalk < 0.5) dips += 0.12 * smoothstep(half_ * 0.45, half_, abs(across));
    else dips -= 0.06;
    dips += 0.25 * smoothstep(0.02, 0.2, vLie.z);
    float stands = level * smoothstep(0.58, 0.64, dips - 0.3 * (1.0 - rain));
    return vec3(rain, stands * rain, smoothstep(0.02, 0.07, slope) * rain);
  }
  /** Rings where drops fall. */
  vec2 rings(vec2 at) {
    vec2 sum = vec2(0.0);
    for (int i = 0; i < 2; i++) {
      vec2 p = at * (i == 0 ? 2.1 : 3.3) + float(i) * 0.37, cell = floor(p), d = fract(p) - 0.5;
      float own = hash(cell), clock = uTime * 1.4 + own * 9.0, t = fract(clock);
      d += (vec2(hash(cell + floor(clock)), hash(cell - floor(clock) + 5.0)) - 0.5) * 0.5;
      float far = length(d) - t * 0.42;
      sum += normalize(d + 0.001) * sin(far * 60.0) * exp(-far * far * 700.0) * (1.0 - t);
    }
    return sum;
  }
  vec3 mirror(vec3 c, vec3 rain, float across, float along, float half_) {
    vec3 eye = normalize(cameraPosition - vPos), n = normalize(vec3(-vLie.x, 1.0, -vLie.y));
    float near = 1.0 - smoothstep(8.0, 26.0, vDist), damp = rain.x * (1.0 - rain.y);
    n.xz += rings(vPos.xz) * 0.055 * rain.y * near;
    // Falling rain never leaves a puddle quite still, so the edges of what it mirrors waver.
    n.xz += (vec2(soft(vPos.xz * 3.1 + uTime * 0.7), soft(vPos.xz * 3.1 + 30.0 - uTime * 0.6)) - 0.5) * 0.035 * rain.y * near;
    // Water runs down along the street, and changes sides at the top of a hill, where there is none of it.
    float fall = dot(vLie.xy, vec2(vWay.x, vWay.y)), bend = across + 0.5 * soft(vec2(along * 0.25, 3.0)), thread = soft(vec2(bend * 5.0, along * 0.1 + sign(fall) * uTime * 0.45)) * 0.65 + soft(vec2(bend * 11.0, along * 0.3 + sign(fall) * uTime * 0.9)) * 0.35;
    float runs = rain.z * smoothstep(0.02, 0.06, abs(fall)) * smoothstep(0.52, 0.72, thread) * (1.0 - smoothstep(14.0, 45.0, vDist));
    // Asphalt keeps its grain under a thin film, so that mirrors softly.
    n.xz += (vec2(soft(vPos.xz * 6.0), soft(vPos.xz * 6.0 + 40.0)) - 0.5) * 0.07 * damp * (1.0 - smoothstep(6.0, 22.0, vDist));
    n = normalize(n);
    float bare = 1.0 - clamp(dot(eye, n), 0.0, 1.0), much = 0.03 + 0.97 * bare * bare * bare * bare;
    float shine = much * mix((0.28 + 0.2 * uNight) * damp + 0.35 * runs, 0.95, rain.y);
    if (shine < 0.004) return c;
    vec3 r = reflect(-eye, n);
    r.y = abs(r.y);
    vec3 seen = blurred(r);
    if (rain.y > 0.01) seen = mix(seen, around(vPos, r), rain.y);
    c = mix(c, seen, shine);
    if (uNight > 0.05 && vWay.z > 0.0) c += uNight * lamplight(across, along, half_, r, rain.y) * mix(0.45 * damp + 0.2 * runs, 1.0, rain.y) * (0.12 + 0.88 * much);
    return c;
  }
`;

export const streetVertex = /* glsl */ `
  #ifdef LOCAL_LANES
  attribute float aLanes;
  varying float vLanes;
  #endif
  attribute float aAlong; attribute vec3 aRoad; attribute vec3 aLie; attribute vec3 aWay;
  varying vec4 vRoad; varying vec3 vPos; varying float vDist; varying vec3 vLie; varying vec3 vWay;
  void main() {
    #ifdef LOCAL_LANES
    vLanes = aLanes;
    #endif
    vRoad = vec4(aRoad.x/512.0, aRoad.z/128.0, aRoad.y/512.0, aAlong); vLie = aLie; vWay = aWay; vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
export const streetFragment = /* glsl */ `
  #ifdef LOCAL_LANES
  varying float vLanes;
  #endif
  ${pitMask}
  ${fog}
  ${photo}
  ${sunlight}
  ${yardLight}
  uniform float uWalk; uniform float uStorm;
  #ifdef LOCAL_PAVING
  uniform sampler2D uAggregate;
  #endif
  varying vec4 vRoad; varying vec3 vPos; varying float vDist;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
  ${wet}
  // 1 between a and b, with edges one pixel soft.
  float within(float x, float a, float b) { float w = max(fwidth(x), 0.001); return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
  float stroke(vec2 p, vec2 a, vec2 b) {
    vec2 d = b - a;
    return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
  }
  // White bicycle stencil with the wheels along the path.
  float bicycle(vec2 p) {
    vec2 a = vec2(-0.49, 0.17), b = vec2(0.49, 0.17), c = vec2(-0.13, 0.17);
    vec2 d = vec2(-0.33, -0.21), e = vec2(0.26, -0.21);
    float r = abs(length(vec2(abs(p.x), p.y) - b) - 0.27);
    r = min(r, min(stroke(p,a,c), stroke(p,a,d)));
    r = min(r, min(stroke(p,c,e), stroke(p,d,e)));
    r = min(r, min(stroke(p,c,vec2(-0.4,-0.35)), stroke(p,b,vec2(0.21,-0.36))));
    r = min(r, min(stroke(p,vec2(-0.5,-0.35),vec2(-0.3,-0.35)), stroke(p,vec2(0.21,-0.36),vec2(0.42,-0.36))));
    float aa = max(fwidth(p.x), fwidth(p.y));
    return 1.0 - smoothstep(0.032 - aa, 0.032 + aa, r);
  }
  void main() {
    #ifdef PITS
    cutPits(vPos.xz);
    #endif
    float across = vRoad.x, free = vRoad.y, half_ = vRoad.z, along = vRoad.w, off = abs(across), close = 1.0 - smoothstep(25.0, 90.0, vDist);
    // Differentiate before wrapping so a stripe boundary cannot widen into a seam.
    float stripeAA = clamp(fwidth(across / 1.3), .001, .249);
    float grain = (soft(vPos.xz * 9.0) - 0.5) * close + (soft(vPos.xz * 0.35) - 0.5) * 0.9;
    vec3 c;
    if (uWalk > 2.5) {
      bool crossing = uWalk > 3.5;
      c = (crossing ? vec3(0.18, 0.45, 0.63) : vec3(0.31, 0.326, 0.335)) * (1.0 + 0.14 * grain);
      float rim = within(half_ - off, 0.06, 0.16);
      if (crossing) rim *= within(fract(along / 1.6), 0.0, 0.6);
      float mark = bicycle(vec2(mod(along + 24.0, 29.0) - 0.5, across)) * close;
      c = mix(c, vec3(0.90, 0.89, 0.84), max(rim, mark));
    } else if (uWalk > 1.5) {
      vec2 block = vPos.xz / vec2(0.65, 0.36);
      block.x += 0.5 * mod(floor(block.y), 2.0);
      float grout = max(within(fract(block.x), 0.0, 0.025), within(fract(block.y), 0.0, 0.045));
      c = vec3(0.69, 0.57, 0.46) * (1.0 + 0.10 * grain + close * (0.32 * (hash(floor(block)) - 0.5) - 0.46 * grout));
    } else if (uWalk > 0.5) {

      float edge = off - half_;
      vec2 paver = vec2((edge-0.36)/1.08, along/0.78);
      paver.y += 0.5*mod(floor(paver.x),2.0);
      if(edge<0.36) paver = vec2(.5,along/1.32);
      vec2 joint = abs(fract(paver+0.5)-0.5);
      float seam = min(joint.x,joint.y);
      float cut = (1.0-smoothstep(0.004,0.035,seam))*close;
      float bevel = (1.0-smoothstep(0.03,0.067,seam))*close;
      float stone = hash(floor(paver));
      c = mix(vec3(0.49,0.495,0.50),vec3(0.76,0.715,0.645),stone);
      if(edge<0.36) c = vec3(0.84,0.81,0.74)*(0.91+0.12*stone);
      c *= (1.0+0.17*grain+0.16*bevel-0.49*cut);
      #if defined(LOCAL_PAVING) && defined(COURTYARD)
      // Staggered precast units with a soldier course behind the kerb.
      vec2 paving = vec2((edge-.36)/.24,along/.42);
      paving.y+=.5*mod(floor(paving.x),2.);
      float footprint = max(fwidth(paving.x),fwidth(paving.y));
      float pavingAA = min(.15,footprint*.5);
      float coarse = texture2D(uAggregate,vPos.xz/8.).r-.5;
      if(edge>=.36){
        vec2 border=abs(fract(paving)-.5);
        float line=smoothstep(.464-pavingAA,.5,max(border.x,border.y));
        float crisp=1.-smoothstep(.1,.66,footprint);
        vec3 sand=mix(vec3(.62,.575,.51),vec3(.74,.688,.605),hash(floor(paving)));
        if(edge<.61) sand*=vec3(.81,.665,.56);
        float patches=soft(vPos.xz*.67);
        float stain=soft(vPos.xz*.29+.18*patches);
        float aged=smoothstep(.53,.74,stain+.16*patches);
        float chip=smoothstep(.2,.38,coarse)*line;
        sand*=mix(vec3(1.),vec3(.75,.76,.72),aged);
        c=mix(c,sand*(.91+.16*patches+.24*coarse-(.36*line+.29*chip)*crisp+.13*grain),close);
      } else {
        float joint=1.-smoothstep(.004,.021,abs(fract(along/.92)-.5));
        float contact=1.-smoothstep(.0,.055,abs(edge-.34));
        c*=(.85+.26*coarse+.13*soft(vPos.xz*3.))*(1.-(.32*joint+.25*contact)*close);
      }
      #endif
      if(edge<0.36){
        vec3 face=normalize(cross(dFdx(vPos),dFdy(vPos)));
        float upright=1.0-smoothstep(.1,.6,abs(face.y));
        c*=1.0-upright*(.31-.09*face.x);
      }
    } else {
      float gutter = half_-off;
      float track = abs(abs(off-half_*0.5)-0.86);
      c = vec3(0.192,0.215,0.25)*(1.0+0.34*grain+0.19*smoothstep(0.06,0.57,track)*close);
      float drain = within(gutter,0.04,0.44)*within(mod(along,16.0),0.1,0.91)*close;
      float slot = within(fract(along*11.0),0.1,0.69);
      c *= 1.0-drain*(.16+.45*slot)*step(6.0,free);
      float worn = 0.72 + 0.28 * soft(vPos.xz * 3.0), line = 0.0;
      #ifdef LOCAL_PAVING
      // World coordinates keep the stone continuous across joins. A second,
      // rotated scale breaks up repetition and mipmaps remove distant sparkle.
      float chips = texture2D(uAggregate,vPos.xz/5.12).r-.5;
      float mottling = texture2D(uAggregate,mat2(.8,.6,-.6,.8)*vPos.xz/86.0).r-.5;
      float clear = smoothstep(.4,3.5,free);
      float rubber = (1.0-smoothstep(.13,.47,track))*clear;
      float dust = (1.0-smoothstep(.04,.64,gutter))*clear;
      c = mix(vec3(.265,.271,.278),vec3(.47,.435,.38),dust*.62);
      c *= 1.0 + .43*chips + .15*mottling + .12*(soft(vPos.xz*.11)-.5) - .115*rubber;
      #ifdef COURTYARD
      // Mid-sized aggregate and uneven wheel polishing remain visible at grazing angles.
      float grit = texture2D(uAggregate,mat2(.6,-.8,.8,.6)*vPos.xz/27.).r-.5;
      float wear = soft(vec2(across*1.6,along*.13));
      c *= 1.+.39*grit+.12*(wear-.5)-rubber*.09*wear;
      c += vec3(.049,.042,.033)*dust*(.5+wear);
      // A worn concrete channel and recessed gratings. Stop at junctions.
      float channel=(1.-smoothstep(.31,.39,gutter))*clear*close;
      float joint=1.-smoothstep(.003,.021,abs(fract(along/1.6)-.5));
      c=mix(c,vec3(.40,.383,.358)*(.92+.15*wear+.19*chips-.29*joint),channel);
      float grate=drain*clear;
      c=mix(c,vec3(.155,.155,.146)*(.87+.24*chips-.63*slot),grate);
      float repair=soft(vPos.xz*.47)+.175*soft(vPos.xz*2.9);
      c*=1.-.19*smoothstep(.8,.85,repair)*close*clear;
      // Coarse repairs, irregular tar seams and a worn shoulder. World space
      // holds the cracks still through road bends, with distance filtering.
      vec2 groundPoint=vPos.xz;
      float widthAA=max(.004,length(fwidth(groundPoint)));
      float nearby=1.-smoothstep(.015,.13,widthAA);
      float grainy=texture2D(uAggregate,groundPoint/10.).r-.5;
      float scars=soft(groundPoint*.66)+.21*soft(groundPoint*3.5)+.04*grainy;
      float crack=1.-smoothstep(.001,.008+.28*widthAA,abs(scars-.53));
      float spall=smoothstep(.56,.79,soft(groundPoint*.89)+.23*wear);
      float verge=1.-smoothstep(.32,1.36,gutter);
      float seam=(1.-smoothstep(.004,.027+widthAA,abs(gutter-.38-.038*wear)));
      float roadBody=1.-channel;
      c*=1.+roadBody*close*(.24*grainy-.35*seam*clear-.39*crack*spall*nearby);
      c+=vec3(.099,.077,.056)*verge*spall*roadBody*clear*close;
      c*=1.-.32*(1.-smoothstep(.02,.21,gutter))*clear*close;
      #endif
      worn = clamp(.82+.36*chips+.2*mottling,.42,.98);
      #ifdef LOCAL_LANES
      if (vLanes >= 1.5 && half_ >= 3.0) {
        float width = 2.0 * half_ / vLanes;
        float stripe = abs(fract((across + half_) / width + .5) - .5) * width;
        float aa = max(.01, .55 * fwidth(across));
        float dash = 1.0 - smoothstep(.16-.04,.16+.04,abs(fract(along / 9.0)-.5));
        line = (1.0-smoothstep(.075-aa,.075+aa,stripe)) * step(.6,gutter) * dash * smoothstep(2.,6.,free);
        if (half_ >= 4.5) line = max(line,within(gutter,.22,.36)*clear);
      }
      #endif
      #endif
      #ifndef LOCAL_PAVING
      // Dashes between lanes, which stop before a crossing.
      if (half_ >= 4.0) line = max(line, within(off, -1.0, 0.07) * within(fract(along / 9.0), 0.0, 0.34) * step(7.0, free));
      if (half_ >= 6.4) line = max(line, within(abs(off - half_ * 0.5), -1.0, 0.07) * within(fract(along / 9.0), 0.0, 0.34) * step(7.0, free));
      if (half_ >= 3.0) {
        line = max(line, within(free, 1.0, 4.0) * (1.0-smoothstep(.25-stripeAA,.25+stripeAA,abs(fract(across / 1.3)-.5))) * step(off, half_ - 0.5));
        line = max(line, within(free, 5.2, 5.6) * step(off, half_ - 0.4));
      }
      #endif
      c = mix(c, vec3(0.80, 0.80, 0.77), line * worn);
    }
    c = mix(c, vec3(0.90, 0.92, 0.95), uSnow * (uWalk > 0.5 ? 0.85 : 0.55));
    float rain = uStorm * (1.0 - uSnow);
    vec3 water = rain > 0.01 ? rainOn(across, along, half_, rain) : vec3(0.0);
    // What soaks up water turns darker.
    c *= mix(1.0, uWalk > 0.5 ? 0.66 : 0.58, water.x) * mix(1.0, 0.8, water.y);
    #ifdef HILLS
    c = mix(c, c * vec3(0.62, 0.64, 0.69), (1.0 - uStorm * 0.8) * (1.0 - reached(vPos, vec3(0.0, 1.0, 0.0))) * smoothstep(0.0, 0.3, uDark));
    #endif
    // Lamplight pools on the street after dark.
    c = c * uGround + c * uNight * vec3(0.62, 0.42, 0.22) * (0.6 + 0.4 * cos(along * 0.2417));
    if (rain > 0.01) c = mirror(c, water, across, along, half_);
    #ifdef COURTYARD
    c *= 1.-dot(surrounding(vPos.xz),vec2(.34,.35));
    if(vDist<105.) {
      c *= 1.-vec3(.42,.38,.32)*porchShadow(vPos);
      c += lampLight(vPos,vec3(0.,1.,0.),uNight)*(uWalk>.5?.43:.25)*(1.+.26*grain);
    }
    #endif
    gl_FragColor = vec4(haze(c, vDist, vPos), 1.0 - smoothstep(210.0, 270.0, vDist));
  }
`;

export const carVertex = /* glsl */ `
  varying vec3 vColor; varying vec3 vN; varying float vUp; varying float vEnd; varying float vDist; varying vec3 vAt; varying vec3 vPos;
  void main() {
    vColor = instanceColor; vAt = position; vPos = (instanceMatrix * vec4(position, 1.0)).xyz;
    vN = normalize(mat3(instanceMatrix) * normal);
    vUp = position.y; vEnd = normal.z;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const carFragment = /* glsl */ `
  ${fog}
  varying vec3 vPos;
  varying vec3 vColor; varying vec3 vN; varying float vUp; varying float vEnd; varying float vDist; varying vec3 vAt;
  void main() {
    // Dark glass around the upper half, body color on the roof and below.
    vec3 c = vN.y < 0.5 && vUp > 1.7 ? vec3(0.16, 0.19, 0.23) : vColor;
    c *= 0.62 * uShade + 0.45 * uBeam / vec3(1.0, 0.91, 0.76) * max(dot(vN, uSun), 0.0);
    #ifdef CLOSE
    if (vUp > 1.74 && vUp < 2.84) c = vec3(0.13, 0.16, 0.20) * (0.5 + 0.5 * uShade);
    // Tires, a bumper line, and lamps the size of real ones.
    if (vUp < 0.62 || abs(vAt.x) > 1.86) c = vec3(0.07) * (0.4 + uShade);
    bool lamp = abs(vEnd) > 0.5 && abs(vAt.x) > 1.05 && abs(vAt.x) < 1.75 && vUp > 1.05 && vUp < 1.5;
    if (lamp) c = vEnd > 0.0 ? vec3(0.85, 0.86, 0.84) : vec3(0.55, 0.08, 0.06);
    #else
    bool lamp = abs(vEnd) > 0.5 && vUp < 1.8;
    #endif
    // Headlights in front, tail lights behind.
    if (lamp) c = mix(c, vEnd > 0.0 ? vec3(1.0, 0.93, 0.78) : vec3(0.85, 0.10, 0.06), uNight);
    gl_FragColor = vec4(haze(c, vDist, vPos), 1.0);
  }
`;
