import { GLYPHS, GROUND, INKS, TILE, TILE_PAD, type Beat, type Lens } from './weave'
import { PRIVATE, PUBLIC, WICK_X } from './score'

const VERTEX = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec4 fiber; // opacity, seam, seed, letter
uniform vec2 lensPosition;
uniform vec2 lensRadii;
uniform float lensPower;
uniform vec4 beat; // flow, reset, seal, wick wake
uniform float pointSize;
flat out vec3 swatch;
void main() {
  vec2 p = position;
  float roll = sin(beat.x * .52 + p.y * 8.);
  p += vec2(.004 * roll, .005 * sin(beat.x * .48 + p.x * 11.));
  vec2 d = (p - lensPosition) / lensRadii;
  float cut = (1. - smoothstep(.24, 1.04, dot(d, d))) * lensPower;

  float seam = fiber.y * (1. - beat.z);
  float threshold = .14 + .037 * mod(fiber.z, 13.);
  bool cipher = seam > threshold;
  float letter = fiber.w;
  float ink = mod(fiber.z, 9.) < 1. ? 1. : 0.;
  float opacity = fiber.x * (1. - cut * (.99 - .66 * seam));
  if (cipher) {
    ink = 2.;
    letter = mod(letter + floor(beat.x * (cut > .26 ? 9. : 2.) + mod(fiber.z, 7.)), ${GLYPHS.length}.);
    opacity += seam * (.12 + .25 * cut);
    p.y += .006 * roll * seam;
  }
  float open = beat.z * fiber.y;
  p.y = mix(p.y, ${PRIVATE} + (p.y - ${PRIVATE}) * .22, open * .85);
  opacity *= 1. - .8 * open;

  float strike = abs(p.x - ${WICK_X});
  float stop = min(abs(p.y - ${PUBLIC[0]}), abs(p.y - ${PUBLIC[1]}));
  float tear = (1. - smoothstep(.07, .23, strike)) * (1. - smoothstep(.008, .038, stop)) * beat.w;
  p.y += .035 * tear;
  opacity *= 1. - .75 * tear;
  gl_Position = vec4(p * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  gl_PointSize = pointSize;
  swatch = vec3(letter, ink, opacity * (1. - .30 * beat.y));
}`
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D atlas;
flat in vec3 swatch;
out vec4 pixel;
void main() {
  const float pad = ${TILE_PAD}.0 / ${TILE}.0;
  vec2 coord = clamp(gl_PointCoord, vec2(pad), vec2(1. - pad));
  vec2 uv = (swatch.xy + coord) / vec2(${GLYPHS.length}.0, ${INKS.length}.0);
  pixel = texture(atlas, uv);
  pixel.a *= swatch.z;
}`

export function makeGlyphs(gl: WebGL2RenderingContext, atlas: HTMLCanvasElement) {
  function compile(kind: number, source: string) {
    const shader = gl.createShader(kind)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
    gl.deleteShader(shader)
    return null
  }

  const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram(), buffer = gl.createBuffer(), texture = gl.createTexture()
  const dispose = () => {
    gl.useProgram(null)
    gl.deleteBuffer(buffer)
    gl.deleteTexture(texture)
    gl.deleteProgram(program)
  }
  if (vs && fs && program) {
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!vs || !fs || !program || !buffer || !texture || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
    dispose()
    return null
  }

  gl.useProgram(program)
  const pointSize = gl.getUniformLocation(program, 'pointSize')
  const lensPosition = gl.getUniformLocation(program, 'lensPosition')
  const lensRadii = gl.getUniformLocation(program, 'lensRadii')
  const lensPower = gl.getUniformLocation(program, 'lensPower')
  const timing = gl.getUniformLocation(program, 'beat')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.enableVertexAttribArray(0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0)
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
  const ground = parseInt(GROUND.slice(1), 16)
  gl.clearColor((ground >> 16) / 255, ((ground >> 8) & 255) / 255, (ground & 255) / 255, 1)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

  let count = 0
  return {
    fit(cells: Float32Array, size: number, dpr: number) {
      count = cells.length / 6
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.bufferData(gl.ARRAY_BUFFER, cells, gl.STATIC_DRAW)
      gl.uniform1f(pointSize, Math.round(size * dpr))
    },
    draw(lens: Lens, beat: Beat) {
      gl.uniform2f(lensPosition, lens.x, lens.y)
      gl.uniform2f(lensRadii, lens.rx, lens.ry)
      gl.uniform1f(lensPower, lens.power)
      gl.uniform4f(timing, beat.flow, beat.reset, beat.seal, beat.wake)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.POINTS, 0, count)
    },
    dispose,
  }
}
