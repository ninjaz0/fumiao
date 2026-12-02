// Bidirectional block matching on reduced keyframes. Recording uses the full
// resolution grid. The low-resolution search runs once, before playback starts.
function motionBytes(
  frames: Uint8Array[],
  w: number,
  h: number,
  columns: number,
  rows: number,
) {
  const maps: Uint8Array[] = [];
  const luminanceAt = (im: Uint8Array, x: number, y: number) =>
    im[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  for (let pair = 0; pair < frames.length - 1; pair++) {
    const map = new Uint8Array(columns * rows * 4);
    for (let direction = 0; direction < 2; direction++) {
      const a = frames[pair + direction],
        b = frames[pair + 1 - direction];
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < columns; col++) {
          const x = Math.floor(((col + 0.5) * w) / columns),
            y = Math.floor(((row + 0.5) * h) / rows);
          function difference(dx: number, dy: number) {
            let error = (Math.abs(dx) + Math.abs(dy)) * 1.5;
            for (let j = -3; j <= 3; j += 2)
              for (let i = -3; i <= 3; i += 2) {
                error += Math.abs(
                  luminanceAt(a, x + i, y + j) -
                    luminanceAt(b, x + i + dx, y + j + dy),
                );
              }
            return error;
          }
          let dx = 0,
            dy = 0,
            error = difference(0, 0);
          if (error > 32) {
            for (let v = -12; v <= 12; v += 3)
              for (let u = -12; u <= 12; u += 3) {
                const d = difference(u, v);
                if (d < error) {
                  error = d;
                  dx = u;
                  dy = v;
                }
              }
            const bx = dx,
              by = dy;
            for (let v = by - 2; v <= by + 2; v++)
              for (let u = bx - 2; u <= bx + 2; u++) {
                const d = difference(u, v);
                if (d < error) {
                  error = d;
                  dx = u;
                  dy = v;
                }
              }
          }
          // Leave scene cuts and unmatched patches to the ordinary dissolve.
          const i = 4 * (row * columns + col) + direction * 2;
          map[i] = 128 + (error <= 16 * 35 ? dx : 0);
          map[i + 1] = 128 + (error <= 16 * 35 ? dy : 0);
        }
    }
    maps.push(map);
  }
  return maps;
}
const vertexSource = `attribute vec2 position;
  varying vec2 uv;
  void main() { uv = vec2(position.x, -position.y) * .5 + .5; gl_Position = vec4(position, 0., 1.); }`;
const fragmentSource = `precision highp float;
  uniform sampler2D sheet, motion;
  uniform vec2 crop, inverseSample, inset;
  uniform float cell, time, zoom, gridSide;
  varying vec2 uv;
  vec4 frame(float i, vec2 p) {
    vec2 box = vec2(mod(i,gridSide),floor(i/gridSide));
    vec2 local = clamp((p-.5)*crop+.5, inset, 1.-inset);
    return texture2D(sheet, (box+local)/gridSide);
  }
  vec4 shift(vec2 p) { return (texture2D(motion,clamp(p,0.,1.))*255.-128.)*inverseSample.xyxy; }
  void main() {
    vec2 p = (uv-.5)/zoom+.5;
    vec4 flow = shift(p);
    vec2 left = p-time*shift(p-time*flow.xy).xy;
    vec2 right = p-(1.-time)*shift(p-(1.-time)*flow.zw).zw;
    gl_FragColor = mix(frame(cell,left), frame(cell+1.,right),smoothstep(0.,1.,time));
  }`;

export function prepareFilmMotion(
  image: HTMLImageElement,
  width: number,
  height: number,
  gridSide: 2 | 4 = 2,
) {
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const gl = surface.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const program = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        release();
        return;
      }
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      release();
      return;
    }
    gl.useProgram(program);
    const attr = gl.getAttribLocation(program, "position");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
    const texture = () => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    };
    const location = (id: string) => gl.getUniformLocation(program, id);
    gl.uniform1i(location("sheet"), 0);
    gl.uniform1i(location("motion"), 1);
    gl.uniform1f(location("gridSide"), gridSide);
    gl.activeTexture(gl.TEXTURE0);
    texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) {
      release();
      return;
    }
    const count = gridSide * gridSide;
    const cw = image.naturalWidth / gridSide,
      ch = image.naturalHeight / gridSide,
      scale = Math.max(width / cw, height / ch);
    const sw = width / scale,
      sh = height / scale;
    gl.uniform2f(location("crop"), sw / cw, sh / ch);
    gl.uniform2f(location("inset"), 0.5 / cw, 0.5 / ch);
    const sample = document.createElement("canvas"),
      k = Math.min(144 / width, 104 / height);
    const w = (sample.width = Math.max(8, Math.round(width * k))),
      h = (sample.height = Math.max(8, Math.round(height * k)));
    const ctx = sample.getContext("2d", { willReadFrequently: true })!;
    const frames = Array.from({ length: count }, (_, i) => {
      ctx.drawImage(
        image,
        (i % gridSide) * cw + (cw - sw) / 2,
        Math.floor(i / gridSide) * ch + (ch - sh) / 2,
        sw,
        sh,
        0,
        0,
        w,
        h,
      );
      const rgb = ctx.getImageData(0, 0, w, h).data;
      return Uint8Array.from(
        { length: w * h },
        (_, j) =>
          (rgb[4 * j] * 77 + rgb[4 * j + 1] * 150 + rgb[4 * j + 2] * 29) >> 8,
      );
    });
    const columns = Math.ceil(w / 4),
      rows = Math.ceil(h / 4);
    gl.uniform2f(location("inverseSample"), 1 / w, 1 / h);
    gl.activeTexture(gl.TEXTURE1);
    const maps = motionBytes(frames, w, h, columns, rows).map((bytes) => {
      const tex = texture();
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        columns,
        rows,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes,
      );
      return tex;
    });
    const cell = location("cell"),
      time = location("time"),
      zoom = location("zoom");
    gl.viewport(0, 0, width, height);
    return {
      draw(ctx: CanvasRenderingContext2D, progress: number, pan: boolean) {
        if (gl.isContextLost()) return false;
        const i = Math.min(count - 2, Math.floor(progress)),
          t = progress - i;
        gl.bindTexture(gl.TEXTURE_2D, maps[i]);
        gl.uniform1f(cell, i);
        gl.uniform1f(time, t);
        gl.uniform1f(
          zoom,
          pan ? 1 + 0.025 * Math.sin((Math.PI * progress) / (count - 1)) : 1,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.drawImage(surface, 0, 0);
        return true;
      },
      release,
    };
  } catch {
    release();
    return;
  }
}
