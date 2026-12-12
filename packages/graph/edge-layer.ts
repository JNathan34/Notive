import type { Network } from './index.ts'
import type { Camera } from './paint.ts'

// One static GPU buffer for dense edge sets. Labels and hit testing stay in
// the same coordinate system as the accessible Canvas 2D fallback.
export function edgeLayer(canvas: HTMLCanvasElement | null, data: Network) {
  if (!canvas || data.edges.length < 3000) return
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return
  const program = gl.createProgram(),
    buffer = gl.createBuffer()
  if (!program || !buffer) return
  const dispose = () => {
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
  }
  function attach(kind: number, code: string) {
    const shader = gl!.createShader(kind)
    if (!shader) return false
    gl!.shaderSource(shader, code)
    gl!.compileShader(shader)
    const ok = gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)
    if (ok) gl!.attachShader(program!, shader)
    gl!.deleteShader(shader)
    return !!ok
  }
  if (
    !attach(
      gl.VERTEX_SHADER,
      `#version 300 es
 in vec2 vertex;
 uniform vec2 size;
 uniform vec3 camera;
 void main(){
  vec2 screen=(vertex*camera.z+camera.xy)/size;
  gl_Position=vec4(screen*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
 }`,
    ) ||
    !attach(
      gl.FRAGMENT_SHADER,
      `#version 300 es
 precision mediump float;
 uniform vec4 tint;
 out vec4 fragment;
 void main(){fragment=tint;}`,
    )
  ) {
    dispose()
    return
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    dispose()
    return
  }
  const coords = new Float32Array(data.edges.length * 4)
  let cursor = 0
  for (const [a, b] of data.edges) {
    coords[cursor++] = data.nodes[a].x
    coords[cursor++] = data.nodes[a].y
    coords[cursor++] = data.nodes[b].x
    coords[cursor++] = data.nodes[b].y
  }
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, coords, gl.STATIC_DRAW)
  const pos = gl.getAttribLocation(program, 'vertex')
  gl.enableVertexAttribArray(pos)
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
  const size = gl.getUniformLocation(program, 'size'),
    camera = gl.getUniformLocation(program, 'camera'),
    tint = gl.getUniformLocation(program, 'tint')
  gl.clearColor(0, 0, 0, 0)
  gl.enable(gl.BLEND)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  return {
    dispose,
    draw: ({ x, y, k }: Camera, w: number, h: number, weight: number, dark: boolean) => {
      if (gl.isContextLost() || !w || !h || !gl.isProgram(program)) return false
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(size, w, h)
      gl.uniform3f(camera, x, y, k)
      const v = dark ? 0.91 : 0.14
      gl.uniform4f(tint, v, v + 0.04, v + 0.02, weight * 0.1)
      if (weight) gl.drawArrays(gl.LINES, 0, coords.length / 2)
      return true
    },
  }
}
