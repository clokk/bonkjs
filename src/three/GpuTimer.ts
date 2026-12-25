/**
 * GpuTimer - how long the graphics card takes over each part of a frame. `mark('scene')` ends the part before and begins
 * this one; `end()` closes the frame. The card answers a few frames late, so `poll()` once a frame takes in what has come.
 *
 * Not every browser lets a page ask (`ok` is false where it does not): then nothing is measured and nothing breaks.
 */
interface Asked { name: string; q: WebGLQuery }

export class GpuTimer {
  readonly ok: boolean;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private free: WebGLQuery[] = []; private asked: Asked[] = []; private open = false;
  private sum = new Map<string, number>(); private frames = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as typeof this.ext; this.ok = !!this.ext;
  }
  mark(name: string): void {
    const { gl, ext } = this; if (!ext) return;
    if (this.open) gl.endQuery(ext.TIME_ELAPSED_EXT);
    const q = this.free.pop() ?? gl.createQuery(); if (!q) { this.open = false; return; }
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q); this.asked.push({ name, q }); this.open = true;
  }
  end(): void { if (!this.ext || !this.open) return; this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.open = false; this.frames++; }
  /** take in what the card has answered. Returns how many answers are still to come */
  poll(): number {
    const { gl, ext } = this; if (!ext) return 0;
    const torn = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;        // its clock was changed under us: what it says of these is not to be believed
    while (this.asked.length && gl.getQueryParameter(this.asked[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const { name, q } = this.asked.shift()!; if (!torn) this.sum.set(name, (this.sum.get(name) ?? 0) + (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6);
      this.free.push(q);
    }
    return this.asked.length;
  }
  /** milliseconds a frame for each part since the last `reset` */
  read(): Record<string, number> { const o: Record<string, number> = {}; for (const [k, v] of this.sum) o[k] = v / Math.max(1, this.frames); return o; }
  reset(): void { this.sum.clear(); this.frames = 0; }
}
