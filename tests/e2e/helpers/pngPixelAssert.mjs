import { inflateSync } from 'node:zlib'

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

export function decodePngRgba(pngBase64) {
  const buf = Buffer.from(pngBase64, 'base64')
  const sig = '89504e470d0a1a0a'
  if (buf.subarray(0, 8).toString('hex') !== sig) {
    throw new Error('Invalid PNG signature')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks = []

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart)
      height = buf.readUInt32BE(dataStart + 4)
      bitDepth = buf[dataStart + 8]
      colorType = buf[dataStart + 9]
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`)
  }

  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const inflated = inflateSync(Buffer.concat(idatChunks))
  const raw = new Uint8Array(height * stride)

  for (let y = 0; y < height; y += 1) {
    const rowIn = y * (stride + 1)
    const filter = inflated[rowIn]
    const rowOut = y * stride
    const prevOut = (y - 1) * stride
    for (let x = 0; x < stride; x += 1) {
      const val = inflated[rowIn + 1 + x]
      const a = x >= bpp ? raw[rowOut + x - bpp] : 0
      const b = y > 0 ? raw[prevOut + x] : 0
      const c = y > 0 && x >= bpp ? raw[prevOut + x - bpp] : 0
      let recon = val
      if (filter === 1) recon = (val + a) & 0xff
      else if (filter === 2) recon = (val + b) & 0xff
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff
      raw[rowOut + x] = recon
    }
  }

  if (bpp === 4) return { width, height, rgba: raw }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
    rgba[j] = raw[i]
    rgba[j + 1] = raw[i + 1]
    rgba[j + 2] = raw[i + 2]
    rgba[j + 3] = 255
  }
  return { width, height, rgba }
}

export function summarizeRgbaPixels({ width, height, rgba }) {
  const totalPixels = width * height
  const step = Math.max(1, Math.floor(totalPixels / 4096))
  const buckets = new Set()
  let lumaSum = 0
  let count = 0
  for (let p = 0; p < totalPixels; p += step) {
    const idx = p * 4
    const r = rgba[idx]
    const g = rgba[idx + 1]
    const b = rgba[idx + 2]
    buckets.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
    lumaSum += 0.2126 * r + 0.7152 * g + 0.0722 * b
    count += 1
  }
  return {
    width,
    height,
    distinctColors: buckets.size,
    nonUniform: buckets.size > 3,
    lumaMean: count > 0 ? lumaSum / count : 0,
  }
}

export function pixelDiffRatio(pngA, pngB, channelThreshold = 10) {
  const a = typeof pngA === 'string' ? decodePngRgba(pngA) : pngA
  const b = typeof pngB === 'string' ? decodePngRgba(pngB) : pngB
  if (a.width !== b.width || a.height !== b.height) return 1
  if (a.width <= 0 || a.height <= 0) return 0
  let diffCount = 0
  let sampled = 0
  for (let y = 0; y < a.height; y += 2) {
    for (let x = 0; x < a.width; x += 2) {
      const ia = (y * a.width + x) * 4
      const ib = (y * b.width + x) * 4
      const dr = Math.abs(a.rgba[ia] - b.rgba[ib])
      const dg = Math.abs(a.rgba[ia + 1] - b.rgba[ib + 1])
      const db = Math.abs(a.rgba[ia + 2] - b.rgba[ib + 2])
      if (dr > channelThreshold || dg > channelThreshold || db > channelThreshold) diffCount += 1
      sampled += 1
    }
  }
  return sampled > 0 ? diffCount / sampled : 0
}

export async function probeWebGLContext(cdp, selector = 'canvas') {
  return cdp.evaluate((sel) => {
    const canvas = document.querySelector(sel)
    if (!canvas) return { found: false }
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
    if (!gl) {
      const has2d = Boolean(canvas.getContext('2d'))
      return { found: true, hasWebGL: false, has2d, width: canvas.width, height: canvas.height }
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    return {
      found: true,
      hasWebGL: true,
      isWebGL2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      glError: gl.getError(),
      renderer: String(renderer || ''),
      width: canvas.width,
      height: canvas.height,
    }
  }, selector)
}

export async function inspectCanvasPixels(cdp, selector = 'canvas') {
  const box = await cdp.getBoundingBox(selector)
  if (!box) throw new Error(`Canvas not visible for selector: ${selector}`)
  const glProbe = await probeWebGLContext(cdp, selector)
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height), scale: 1 },
  })
  const decoded = decodePngRgba(data)
  const summary = summarizeRgbaPixels(decoded)
  return {
    pngBase64: data,
    ...decoded,
    ...summary,
    glProbe,
  }
}

export async function runStandaloneWebGL2Probe(cdp) {
  await cdp.navigate('about:blank')
  const probe = await cdp.evaluate(() => {
    document.body.style.margin = '0'
    document.body.innerHTML = '<canvas id="mlab-gl-probe" width="240" height="180" style="display:block"></canvas>'
    const canvas = document.getElementById('mlab-gl-probe')
    const gl = canvas.getContext('webgl2')
    if (!gl) return { hasWebGL2: false }
    const vsSrc = '#version 300 es\nin vec2 pos; void main(){ gl_Position = vec4(pos, 0.0, 1.0); }'
    const fsSrc =
      '#version 300 es\nprecision mediump float; out vec4 frag; void main(){ frag = vec4(0.9, 0.4, 0.2, 1.0); }'
    const compile = (type, src) => {
      const sh = gl.createShader(type)
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      return sh
    }
    const prog = gl.createProgram()
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc))
    gl.linkProgram(prog)
    const linkOk = gl.getProgramParameter(prog, gl.LINK_STATUS)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0.7, -0.7, -0.6, 0.7, -0.6]), gl.STATIC_DRAW)
    gl.useProgram(prog)
    const loc = gl.getAttribLocation(prog, 'pos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    gl.viewport(0, 0, 240, 180)
    gl.clearColor(0.1, 0.2, 0.3, 1.0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      hasWebGL2: true,
      linkOk: Boolean(linkOk),
      glError: gl.getError(),
      renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
    }
  })
  if (!probe?.hasWebGL2 || !probe?.linkOk || probe.glError !== 0) {
    throw new Error(`Standalone WebGL2 probe failed: ${JSON.stringify(probe)}`)
  }
  const shot = await inspectCanvasPixels(cdp, '#mlab-gl-probe')
  if (shot.distinctColors < 2) {
    throw new Error(`Standalone WebGL2 triangle rasterization produced uniform output: ${shot.distinctColors} colors`)
  }
  return { ...probe, distinctColors: shot.distinctColors, lumaMean: shot.lumaMean }
}
