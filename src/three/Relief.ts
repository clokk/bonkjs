/**
 * Relief - hills, terraces, pits, and ground that moves, for a game whose rules are flat.
 *
 * The rules, and every mesh, go on as if the ground were a table: a place is (x, y, z) and `y` is how far ABOVE THE GROUND
 * it is. This lifts all of it, as it is drawn, by the height of the ground at that place: bodies, walls, effects and their
 * shadows, in whatever material they are made of, because the lift is written into every vertex program the renderer makes.
 * Change the heights while the game runs (a pit falls in, a hill is blown open) and whatever stands there goes with them.
 *
 *   const relief = new Relief(renderer);              // before anything is drawn
 *   relief.shape((x, z) => ...); relief.push();        // once a frame is enough: it sends only what changed
 *   camera.position.y += relief.at(x, z);              // the camera is yours to lift, and so are points you project
 *
 * It covers 512 by 512 units about the origin, one height a unit; beyond that the ground keeps the height of the edge.
 * A thing that must not be bent (a card that faces the eye, a health bar) declares `vec2 pivot;` in its vertex program and sets
 * it to the place it stands at: then all of it is lifted by the ground there.
 * Bodies (skinned meshes) are lifted by the ground under their middle and only their feet by the ground under each foot, so that
 * nobody leans over on a slope, and a tail over a cliff's edge hangs there. (One laid out by its bones alone, far from where its
 * mesh stands, is yours to lift: add `at()` to the bones and call it LEVEL.)
 * What must stay level (water, clouds, far hills) says so: `defines: { LEVEL: '' }`. A mesh follows the ground only where it
 * has vertices: a field wants a grid, not two triangles. Programs for a whole screen are left alone.
 */
import * as THREE from 'three';

export const RELIEF_N = 512;
const N = RELIEF_N, HALF = N / 2;

const PARS = /* glsl */ `
#define RELIEF
uniform highp sampler2D tRelief;
float reliefAt(vec2 p) { return textureLod(tRelief, (p + ${HALF}.0) / ${N}.0, 0.0).r; }
vec2 reliefSlope(vec2 p) { return vec2(reliefAt(p + vec2(0.75, 0.0)) - reliefAt(p - vec2(0.75, 0.0)), reliefAt(p + vec2(0.0, 0.75)) - reliefAt(p - vec2(0.0, 0.75))) / 1.5; }
#ifdef USE_SKINNING
  // a body: by the ground under its middle; its feet by the ground under each, unless that is over an edge: then it hangs there, it is not dragged to the next level
  float reliefBody(vec3 w) { float mid = reliefAt(modelMatrix[3].xz), d = reliefAt(w.xz) - mid; return mid + d * (1.0 - smoothstep(1.3, 2.4, abs(d))) * (1.0 - smoothstep(0.2, 2.6, w.y)); }
#endif
`;
/** where a vertex came out, taken back into the world, lifted, and put out again (a lens or a sun: either kind of projection) */
const LIFT = (depth: boolean, pivot: boolean): string => /* glsl */ `
void main() {
  flatMain();
  vec4 c = gl_Position; if (c == vec4(2.0, 2.0, 2.0, 1.0)) return;
  mat4 P = projectionMatrix; vec3 v;
  if (P[3][3] < 0.5) { v.z = -c.w; v.x = (c.x - P[2][0] * v.z) / P[0][0]; v.y = (c.y - P[2][1] * v.z) / P[1][1]; }
  else v = vec3((c.x - P[3][0]) / P[0][0], (c.y - P[3][1]) / P[1][1], (c.z - P[3][2]) / P[2][2]);
  vec3 w = transpose(mat3(viewMatrix)) * (v - viewMatrix[3].xyz);
  #ifdef USE_SKINNING
    float up = reliefBody(w);
  #else
    float up = reliefAt(${pivot ? 'pivot' : 'w.xz'});
  #endif
  gl_Position = c + P * vec4(mat3(viewMatrix) * vec3(0.0, up, 0.0), 0.0);
  ${depth ? 'vZ += gl_Position.w - c.w;' : ''}
}`;

/** a vertex program, lifted; or as it was, if it is not one that stands in the world */
export function lifted(src: string): string {
  if (!/\bgl_Position\b/.test(src) || !/\bviewMatrix\b/.test(src) || /#define LEVEL\b/.test(src) || /xyww/.test(src) || /gl_Position\s*=\s*vec4\s*\(\s*position/.test(src)) return src;
  const main = /void\s+main\s*\(\s*(void)?\s*\)/; if (!main.test(src)) return src;
  // (the declarations go after three's own preamble, which ends with the line that says so; a `#version` must stay first)
  const depth = /varying\s+float[^;]*\bvZ\b/.test(src) && /vZ\s*=\s*-/.test(src), body = src.replace(main, 'void flatMain()');
  const at = body.search(/uniform mat4 viewMatrix;/), cut = at < 0 ? 0 : body.indexOf('\n', at) + 1;
  return body.slice(0, cut) + PARS + body.slice(cut) + LIFT(depth, /\bvec2 pivot;/.test(src));
}

export class Relief {
  /** the heights themselves, a row of x at a time. Write to them freely, then say where with `touch` */
  h = new Float32Array(N * N);
  private tex: WebGLTexture; private gl: WebGL2RenderingContext; private unit: number; private half = new Uint16Array(N * N);
  private lo = [N, N]; private hi = [-1, -1];

  constructor(renderer: THREE.WebGLRenderer) {
    const gl = (this.gl = renderer.getContext() as WebGL2RenderingContext); this.unit = (gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number) - 1;
    this.tex = gl.createTexture()!;
    this.bound(() => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, N, N, 0, gl.RED, gl.HALF_FLOAT, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    });
    this.touch(); this.push();
    // every program made from here on is lifted. The last texture unit is ours, and stays bound: three hands them out from the first
    const source = gl.shaderSource.bind(gl), use = gl.useProgram.bind(gl), known = new WeakSet<WebGLProgram>();
    gl.shaderSource = (s, src) => source(s, gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.VERTEX_SHADER ? lifted(src) : src);
    gl.useProgram = (p) => { use(p); if (p && !known.has(p)) { known.add(p); const at = gl.getUniformLocation(p, 'tRelief'); if (at) gl.uniform1i(at, this.unit); } };
  }
  /** with our texture in hand, and three's own put back after: it does not know we were here */
  private bound(f: () => void): void {
    const gl = this.gl, was = gl.getParameter(gl.ACTIVE_TEXTURE) as number, flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean, al = gl.getParameter(gl.UNPACK_ALIGNMENT) as number, pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean, pbo = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) as WebGLBuffer | null;
    gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2); if (pbo) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    f();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre); gl.pixelStorei(gl.UNPACK_ALIGNMENT, al); if (pbo) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pbo); gl.activeTexture(was);
  }
  /** all of it from a rule */
  shape(f: (x: number, z: number) => number): void { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this.h[i + j * N] = f(i - HALF + 0.5, j - HALF + 0.5); this.touch(); }
  /** these heights have changed (all of them, if it is not said which) */
  touch(x0 = -HALF, z0 = -HALF, x1 = HALF, z1 = HALF): void {
    const c = (v: number): number => Math.max(0, Math.min(N - 1, v));
    this.lo[0] = Math.min(this.lo[0], c(Math.floor(x0 + HALF) - 1)); this.lo[1] = Math.min(this.lo[1], c(Math.floor(z0 + HALF) - 1)); this.hi[0] = Math.max(this.hi[0], c(Math.ceil(x1 + HALF) + 1)); this.hi[1] = Math.max(this.hi[1], c(Math.ceil(z1 + HALF) + 1));
  }
  /** send what changed */
  push(): void {
    const [x0, z0] = this.lo, [x1, z1] = this.hi; if (x1 < x0 || z1 < z0) return; const w = x1 - x0 + 1, d = z1 - z0 + 1, to = THREE.DataUtils.toHalfFloat, o = this.half; let n = 0;
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) o[n++] = to(this.h[i + j * N]);
    const gl = this.gl; this.bound(() => gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, z0, w, d, gl.RED, gl.HALF_FLOAT, o.subarray(0, n))); this.lo = [N, N]; this.hi = [-1, -1];
  }
  /** how high the ground is, exactly as it is drawn */
  at(x: number, z: number): number { return heightAt(this.h, x, z); }
}
/** a height out of such a field, between its four nearest */
export function heightAt(h: Float32Array, x: number, z: number): number {
  const a = Math.max(0, Math.min(N - 1.001, x + HALF - 0.5)), b = Math.max(0, Math.min(N - 1.001, z + HALF - 0.5)), i = a | 0, j = b | 0, u = a - i, v = b - j, k = i + j * N;
  return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + N] * (1 - u) + h[k + N + 1] * u) * v;
}
