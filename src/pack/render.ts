/** Draws the folded pack. Flat pieces with one picture need no 3D library: a buffer of triangles and thirty lines of shader do. */
import type { Pt } from "../draw/model";
import { areaOf } from "./model";
import { folded, middleOf, type P3, type Piece } from "./fold";

/** A flat outline cut into triangles, as places in the ring. All of them go round the same way, so that front and back can be told apart. */
export function triangles(ring: readonly Pt[]): number[] {
  const left = ring.map((_, i) => i);
  if (areaOf(ring as Pt[]) < 0) left.reverse();
  const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const out: number[] = [];
  while (left.length > 3) {
    const n = left.length;
    let cut = -1;
    for (let i = 0; i < n && cut < 0; i++) {
      const [ia, ib, ic] = [left[(i + n - 1) % n]!, left[i]!, left[(i + 1) % n]!];
      const [a, b, c] = [ring[ia]!, ring[ib]!, ring[ic]!];
      const turn = cross(a, b, c);
      if (turn < 0) continue;
      // A point on a straight line can go without leaving a triangle.
      if (turn > 1e-9) {
        if (left.some((k) => k !== ia && k !== ib && k !== ic && cross(a, b, ring[k]!) > 1e-9 && cross(b, c, ring[k]!) > 1e-9 && cross(c, a, ring[k]!) > 1e-9)) continue;
        out.push(ia, ib, ic);
      }
      cut = i;
    }
    // Only an outline that crosses itself gets here. Drawing a little wrong is better than never ending.
    if (cut < 0) { out.push(left[0]!, left[1]!, left[2]!); cut = 1; }
    left.splice(cut, 1);
  }
  if (left.length === 3) out.push(...left);
  return out;
}

const VERTEX = `#version 300 es
in vec3 at; in vec3 normal; in vec2 uv;
uniform vec2 turn; uniform vec3 mid; uniform float r; uniform vec2 fit;
out vec2 v; out vec3 n;
vec3 turned(vec3 p) {
  float c = cos(turn.y), s = sin(turn.y);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  c = cos(turn.x); s = sin(turn.x);
  return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
}
void main() {
  vec3 p = turned(at - mid) / r;
  n = turned(normal); v = uv;
  gl_Position = vec4(p.x * fit.x, -p.y * fit.y, -p.z * 0.7, 1.0 - p.z / 4.0);
}`;
// Sides are a little darker, or white board shows no edges. The inside is plain board.
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 v; in vec3 n; uniform sampler2D art; out vec4 o;
void main() {
  vec4 a = texture(art, v);
  if (a.a < 0.5) discard;
  vec3 m = normalize(n);
  float light = dot(gl_FrontFacing ? m : -m, normalize(vec3(-0.35, -0.5, 1.0)));
  vec3 c = gl_FrontFacing ? a.rgb : vec3(0.81, 0.77, 0.68);
  o = vec4(c * (0.74 + 0.26 * clamp(light, 0.0, 1.0)), 1.0);
}`;

export interface Art { canvas: HTMLCanvasElement; box: readonly [number, number, number, number] }
export interface Scene { fold(how: number): void; draw(x: number, y: number): void; close(): void }

/** Undefined when the browser has no 3D. Angles in degrees. */
export function scene(canvas: HTMLCanvasElement, pieces: readonly Piece[], art: Art): Scene | undefined {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true });
  if (!gl) return undefined;
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.error(gl.getProgramInfoLog(program)); return undefined; }
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art.canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
  if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, from] of [["at", 3, 0], ["normal", 3, 12], ["uv", 2, 24]] as const) {
    const a = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, size, gl.FLOAT, false, 32, from);
  }
  gl.enable(gl.DEPTH_TEST);
  // On the page y runs down, on the screen it runs up: what goes round to the right is the front.
  gl.frontFace(gl.CW);
  const uniform = (n: string) => gl.getUniformLocation(program, n);
  const [uTurn, uMid, uR, uFit] = [uniform("turn"), uniform("mid"), uniform("r"), uniform("fit")];

  const cuts = pieces.map((p) => triangles(p.shape[0]!));
  const [x0, y0, x1, y1] = art.box;
  let count = 0;
  let mid: { c: P3; r: number } = { c: [0, 0, 0], r: 1 };
  return {
    fold(how) {
      const at = folded(pieces, how);
      mid = middleOf(at);
      const data: number[] = [];
      cuts.forEach((cut, i) => {
        const ps = at[i]!;
        const flat = pieces[i]!.shape[0]!;
        for (let t = 0; t < cut.length; t += 3) {
          const [a, b, c] = [ps[cut[t]!]!, ps[cut[t + 1]!]!, ps[cut[t + 2]!]!];
          const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as const;
          const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
          for (let k = 0; k < 3; k++) { const j = cut[t + k]!; data.push(...ps[j]!, ...n, (flat[j]!.x - x0) / (x1 - x0), (flat[j]!.y - y0) / (y1 - y0)); }
        }
      });
      count = data.length / 8;
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    },
    draw(x, y) {
      const dots = Math.min(2, window.devicePixelRatio || 1);
      const [w, h] = [Math.round(canvas.clientWidth * dots), Math.round(canvas.clientHeight * dots)];
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const s = Math.min(w, h) * 0.95;
      gl.uniform2f(uTurn, (x * Math.PI) / 180, (y * Math.PI) / 180);
      gl.uniform3f(uMid, ...mid.c);
      gl.uniform1f(uR, mid.r);
      gl.uniform2f(uFit, s / w, s / h);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    },
    // Browsers allow only a few of these at a time.
    close() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}
