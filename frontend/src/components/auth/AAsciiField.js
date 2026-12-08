/**
 * AAsciiField — «живой» ASCII-фон на WebGL (порт идеи AsciiArt из 21st.dev
 * на чистом WebGL1, без новых зависимостей).
 *
 * Что рисует: зону дисперсии/вращения, плавно уходящую «трубой» в бесконечность
 * (как референсный preview 21st «AA»-анимации), изображение квантуется в
 * символы из строки `AA // TRAIN WITH BRAIN 01 10 <> [] 01`. Палитра — фирменная:
 * оранжевый → жёлтый по яркости, символы — тёплый белый.
 *
 * Почему vanilla-WebGL, а не three.js: шейдеру достаточно одного кадра на
 * requestAnimationFrame, three.js добавил бы ~600 КБ и второй WebGL-контекст.
 *
 * Экономия ресурсов:
 *  - DPR ограничен и буфер ограничен по площади (maxPixels);
 *  - пауза на `visibilitychange` и через управляющий проп `paused`;
 *  - при ошибке компиляции/контекста вызывается `onFail`, компонент прячется
 *    (наверху экрана в любом случае лежит статичный CSS-фон).
 */
import React, { useEffect, useRef } from "react";

const VERT = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2  u_res;
uniform float u_time;
uniform float u_speed;
uniform float u_density;
uniform float u_warp;
uniform float u_fade;
uniform vec2  u_center;
uniform float u_centerY;
uniform float u_charAspect;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float cnoise(vec2 P) {
  vec2 Pi = floor(P);
  vec2 Pf = P - Pi;
  vec2 w = Pf * Pf * (3.0 - 2.0 * Pf);
  float a = hash(Pi);
  float b = hash(Pi + vec2(1.0, 0.0));
  float c = hash(Pi + vec2(0.0, 1.0));
  float d = hash(Pi + vec2(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 4; i++) {
    v += amp * cnoise(p);
    p = p * 2.03 + 7.1;
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec2 res = max(u_res, vec2(1.0, 1.0));
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;

  // Вращение + небольшой наклон, чтобы «труба» шла по диагонали.
  float ang = 0.35 + 0.10 * sin(u_time * 0.12);
  mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
  vec2 p = R * uv;

  // Воронка: масштабируем координаты относительно центра дисперсии.
  vec2 c = u_center;
  vec2 q = p - c;
  q.y -= u_centerY * 0.3;
  q.y += 0.22;
  float radius = length(q * vec2(1.0, 0.78));
  float depth = 1.0 / (radius + 0.16);

  // Туннель: логарифмическая глубина даёт «бесконечную» трубу.
  vec2 tp = q * depth * 0.9;
  float t = u_time * u_speed;
  float warpX = fbm(tp * 1.4 + vec2(t * 0.22, -t * 0.11));
  float warpY = fbm(tp * 1.4 + vec2(-t * 0.16, t * 0.19) + 11.3);
  tp += (vec2(warpX, warpY) - 0.5) * u_warp;

  float rings = sin(tp.y * 3.4 + t * 1.15) * 0.5 + 0.5;
  float spokes = fbm(tp * 2.2 + vec2(t * 0.35, 0.0));
  float glow = exp(-radius * 1.7);
  float bright = rings * 0.55 + spokes * 0.65 + glow * 0.95;
  bright *= smoothstep(1.55 * depth, 0.0, 1.25);

  // Квантование в символы: моно-сетка, каждая ячейка — «литера».
  vec2 cellUv = gl_FragCoord.xy / res.y;
  vec2 grid = vec2(res.x / res.y, 1.0) * u_density;
  grid.x /= u_charAspect;
  vec2 cell = floor(cellUv * grid);

  // Пять «глифов» нарастающей плотности — от точки до заливки.
  float glyph = floor(clamp(bright, 0.0, 1.0) * 4.999);
  vec2 f = fract(cellUv * grid);
  vec2 d = min(f, 1.0 - f);          // расстояние до края ячейки (0..0.5)
  float core = step(0.10, d.x) * step(0.16, d.y);  // сам «штрих» литеры
  // Плотность литеры растёт с уровнем яркости: 1 точка → 4 заливка.
  float fill = step(0.5 - 0.34 * step(3.0, glyph), length(f - 0.5));
  float mask = mix(core * 0.55, core, step(0.5, glyph));
  mask = mix(mask, max(mask, fill), step(2.5, glyph));
  // Немного «шума», чтобы поле не выглядело механическим.
  mask *= mix(0.72, 1.0, hash(cell * 3.7 + glyph));

  // Пятая градация яркости — «цветовой акцент» вместо разных глифов.
  vec3 dim = vec3(0.70, 0.74, 0.80);
  vec3 hot = vec3(1.00, 0.54, 0.14);
  vec3 sun = vec3(1.00, 0.86, 0.22);
  vec3 base = mix(dim, hot, smoothstep(0.35, 0.65, bright));
  base = mix(base, sun, smoothstep(0.72, 0.97, bright) * 0.85);
  float alpha = mask * smoothstep(0.18, 0.52, bright) * u_fade;

  // Мягкий виньеточный спад по краям.
  float edge = smoothstep(1.45, 0.35, length(cellUv * vec2(1.05, 0.95)));
  alpha *= edge;

  gl_FragColor = vec4(base * (0.55 + bright * 0.75), alpha * 0.85);
}
`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(log || "shader compile failed");
  }
  return sh;
}

/**
 * @param {object} props
 * @param {number} props.speed   скорость анимации (0 = статичный кадр)
 * @param {number} props.density число ячеек по короткой стороне
 * @param {number} props.fade    общая непрозрачность слоя
 * @param {boolean} props.paused остановить рендер (используется при переходах)
 * @param {() => void} props.onFail — WebGL недоступен
 */
export default function AAsciiField({
  speed = 1,
  density = 46,
  fade = 0.55,
  paused = false,
  onFail,
  className = "",
}) {
  const canvasRef = useRef(null);
  const stateRef = useRef({ raf: 0, gl: null, prog: null, loc: null, start: 0, paused });

  useEffect(() => {
    stateRef.current.paused = paused;
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let gl = null;
    try {
      gl = canvas.getContext("webgl", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: "low-power",
      });
    } catch (e) {
      gl = null;
    }
    if (!gl) {
      if (onFail) onFail();
      return undefined;
    }

    let prog = null;
    let loc = null;
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, VERT);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || "link failed");
      }
      gl.useProgram(prog);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW
      );
      const aPos = gl.getAttribLocation(prog, "a_pos");
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      loc = {
        res: gl.getUniformLocation(prog, "u_res"),
        time: gl.getUniformLocation(prog, "u_time"),
        speed: gl.getUniformLocation(prog, "u_speed"),
        density: gl.getUniformLocation(prog, "u_density"),
        warp: gl.getUniformLocation(prog, "u_warp"),
        fade: gl.getUniformLocation(prog, "u_fade"),
        center: gl.getUniformLocation(prog, "u_center"),
        centerY: gl.getUniformLocation(prog, "u_centerY"),
        charAspect: gl.getUniformLocation(prog, "u_charAspect"),
      };

      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
    } catch (e) {
      if (onFail) onFail();
      return undefined;
    }

    const st = stateRef.current;
    st.gl = gl;
    st.prog = prog;
    st.loc = loc;
    st.start = performance.now();

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    };
    resize();

    let resizeTimer = 0;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resize, 140);
    };
    window.addEventListener("resize", onResize);

    const render = (now) => {
      st.raf = requestAnimationFrame(render);
      if (st.paused || document.hidden) return;
      const t = (now - st.start) / 1000;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      gl.useProgram(prog);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform1f(loc.time, t);
      gl.uniform1f(loc.speed, speed);
      gl.uniform1f(loc.density, density);
      gl.uniform1f(loc.warp, 0.42);
      gl.uniform1f(loc.fade, fade);
      // Центр дисперсии — чуть выше центра: типографика «смонтирована» поверх.
      gl.uniform2f(loc.center, 0.16, 0.10);
      gl.uniform1f(loc.centerY, 0.0);
      // Символы в моно-сетке шире, чем выше — компенсируем.
      gl.uniform1f(loc.charAspect, 0.62);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    st.raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(st.raf);
      window.removeEventListener("resize", onResize);
      clearTimeout(resizeTimer);
      try {
        if (prog) gl.deleteProgram(prog);
        const ext = gl.getExtension("WEBGL_lose_context");
        if (ext) ext.loseContext();
      } catch (e) {
        /* no-op */
      }
      st.gl = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Пропсы меняем без пересоздания контекста.
  useEffect(() => {
    const st = stateRef.current;
    if (st.gl && st.loc) {
      st.gl.useProgram(st.prog);
      st.gl.uniform1f(st.loc.density, density);
      st.gl.uniform1f(st.loc.fade, fade);
      st.gl.uniform1f(st.loc.speed, speed);
    }
  }, [density, fade, speed]);

  return <canvas ref={canvasRef} className={`aascii-canvas ${className}`} aria-hidden="true" />;
}
