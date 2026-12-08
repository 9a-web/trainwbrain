/**
 * VelarisField — анимированный WebGL-фон «Velaris» (21st.dev, @amanshakya307)
 * в варианте для TrainWithBrain.
 *
 * Слой живёт поверх ASCII-поля и под сеткой: широкие «живые» градиенты из
 * трёх слоёв simplex-шума, виньеточное свечение и плёночное зерно. Оригинал
 * рисует непрозрачный кадр; здесь включается альфа, поэтому слой можно
 * смешивать с топографией символов и карточкой.
 *
 * Отличия от исходного компонента (важно для телефонов в Telegram-WebView):
 *  - размер буфера ограничен (dpr ≤ 1.5), пауза в фоне и при скрытой вкладке;
 *  - уважается prefers-reduced-motion: рисуется один статичный кадр;
 *  - при отсутствии WebGL компонент ничего не рендерит (CSS-фон остаётся).
 */
import React, { useEffect, useRef } from "react";
import { VELARIS_FRAG, VELARIS_VERT } from "@/components/auth/velarisShaders";

const hexToRgb = (hex) => {
  const k = String(hex).replace("#", "");
  return [
    parseInt(k.slice(0, 2), 16) / 255,
    parseInt(k.slice(2, 4), 16) / 255,
    parseInt(k.slice(4, 6), 16) / 255,
  ];
};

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
 * @param {string[]} props.colors 4 цвета смешивания
 * @param {string} props.bg       базовый цвет
 * @param {number} props.speed    скорость эволюции (как в оригинале: 0–4)
 * @param {number} props.grain    сила зерна 0–1
 * @param {number} props.opacity  общая непрозрачность слоя (CSS)
 */
export default function VelarisField({
  colors = ["#ff8a24", "#ffda24", "#ff5e00", "#7a1a00"],
  bg = "#1c1c1c",
  speed = 1.6,
  grain = 0.28,
  opacity = 0.55,
  className = "",
}) {
  const canvasRef = useRef(null);
  const stateRef = useRef({ raf: 0, paused: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let gl = null;
    try {
      gl = canvas.getContext("webgl", {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
      });
    } catch (e) {
      gl = null;
    }
    if (!gl) return undefined;

    let prog = null;
    let loc = null;
    try {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VELARIS_VERT));
      gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, VELARIS_FRAG));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p) || "link failed");
      }
      prog = p;
      gl.useProgram(prog);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const pos = gl.getAttribLocation(prog, "position");
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

      loc = {
        res: gl.getUniformLocation(prog, "u_resolution"),
        time: gl.getUniformLocation(prog, "u_time"),
        grain: gl.getUniformLocation(prog, "u_grain"),
        colors: gl.getUniformLocation(prog, "u_colors"),
        bg: gl.getUniformLocation(prog, "u_bg"),
      };
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
    } catch (e) {
      return undefined;
    }

    const palette = new Float32Array(colors.slice(0, 4).flatMap(hexToRgb));
    const bgRgb = hexToRgb(bg);

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const resize = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    };
    resize();
    let rz = 0;
    const onResize = () => {
      clearTimeout(rz);
      rz = setTimeout(resize, 150);
    };
    window.addEventListener("resize", onResize);

    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      /* no-op */
    }

    const st = stateRef.current;
    const t0 = performance.now();

    const draw = (now) => {
      st.raf = requestAnimationFrame(draw);
      if (st.paused || document.hidden) return;
      const t = reduced ? 12 : (now - t0) / 1000;
      gl.useProgram(prog);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform1f(loc.time, t * speed);
      gl.uniform1f(loc.grain, grain);
      gl.uniform3f(loc.bg, bgRgb[0], bgRgb[1], bgRgb[2]);
      gl.uniform3fv(loc.colors, palette);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    st.raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(st.raf);
      window.removeEventListener("resize", onResize);
      clearTimeout(rz);
      try {
        if (prog) gl.deleteProgram(prog);
        const ext = gl.getExtension("WEBGL_lose_context");
        if (ext) ext.loseContext();
      } catch (e) {
        /* no-op */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`velaris-canvas ${className}`}
      style={{ opacity }}
      aria-hidden="true"
    />
  );
}
