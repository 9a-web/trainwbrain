"use client";

/**
 * Nimbus UI · Liquid Navbar — "Waterline"
 * A pill of water. The active drop stretches toward the item you pick, splits into
 * droplets on long jumps and merges back with a ripple. The cursor lifts a meniscus,
 * every tap sends a wave along the pill, and each icon plays its own little scene.
 * Water is drawn by a tiny WebGL shader (only inside the pill, paused off-screen);
 * without WebGL it falls back to a CSS drop. No dependencies besides React.
 * by guglielmogiannattasio.it
 */

import * as React from "react";

/* ---------- icons ---------- */
const I = (d) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const NimbusIcons = {
  home: I(<><path d="M3.5 11.2 12 4l8.5 7.2" /><path d="M6 9.6V20h12V9.6" /><path className="nv-door" d="M10 20v-5h4v5Z" /></>),
  globe: I(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17" /></>),
  plane: I(<path d="M21 12.2 3.6 5.4l2.7 6.8-2.7 6.4L21 12.2Zm-14.7 0H13" />),
  drop: I(<path d="M12 3.5s6 6.4 6 10.6a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5Z" />),
  user: I(<><circle cx="12" cy="8.5" r="3.8" /><path d="M4.8 20c1.2-3.4 4-5 7.2-5s6 1.6 7.2 5" /></>),
};

const DEFAULT_ITEMS = [
  { label: "Home", icon: NimbusIcons.home, fx: "glow" },
  { label: "Explore", icon: NimbusIcons.globe, fx: "spin" },
  { label: "Flights", icon: NimbusIcons.plane, fx: "plane" },
  { label: "Weather", icon: NimbusIcons.drop, fx: "drop" },
  { label: "Profile", icon: NimbusIcons.user, fx: "wave" },
];

const PAD = 14; // canvas bleed around the pill, for shadows and ripples

/* ---------- styles ---------- */
const NIMBUS_CSS = `
.nimbus-nav{--n-tint:rgba(255,255,255,.62);--n-fg:#0B132B;--n-fg-soft:rgba(11,19,43,.6);--n-rim:rgba(255,255,255,.7);
  position:relative;display:inline-flex;align-items:center;gap:2px;padding:6px;border-radius:999px;isolation:isolate;
  font-family:ui-sans-serif,-apple-system,"SF Pro Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;user-select:none;-webkit-tap-highlight-color:transparent}
.nimbus-nav[data-tone="dark"]{--n-tint:rgba(14,22,38,.97);--n-fg:#FFFFFF;--n-fg-soft:rgba(241,247,255,.82);--n-rim:rgba(255,255,255,.34)}
/* No backdrop-filter here on purpose. A live blur on a bar that also repaints a
   WebGL canvas forces the compositor to re-sample the blurred backdrop every
   frame; on Android WebViews that is the single most expensive thing on the
   screen (measured: the same bar went from ~10 fps to ~60 fps without it).
   The translucent fill + inner rim + the shader's own refraction carry the
   glass look instead. */
.nimbus-glass{position:absolute;inset:0;border-radius:inherit;z-index:-2;overflow:hidden;
  background:
    linear-gradient(180deg,rgba(255,255,255,.10),rgba(255,255,255,0) 42%,rgba(0,0,0,.06)),
    var(--n-tint);
  box-shadow:inset 0 1px 1px var(--n-rim),inset 0 0 0 1px rgba(255,255,255,.2),0 12px 32px -14px rgba(0,40,90,.5),0 2px 6px rgba(0,40,90,.1),
    inset 0 -10px 18px -14px rgba(0,162,255,.35)}
.nimbus-nav[data-refract="on"] .nimbus-glass{-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px)}
.nimbus-water{position:absolute;left:-${PAD}px;top:-${PAD}px;z-index:-1;pointer-events:none}
.nimbus-nav[data-gl="off"] .nimbus-water{display:none}
.nimbus-drop{display:none;position:absolute;top:5px;bottom:5px;left:0;border-radius:999px;z-index:-1;pointer-events:none;
  /* Только transform: элемент живёт на собственном слое, поэтому анимация не
     трогает layout и не заставляет перерисовывать панель. */
  will-change:transform;transform-origin:0 50%;backface-visibility:hidden;
  background:radial-gradient(120% 140% at 32% 0%,rgba(255,255,255,.8),rgba(255,255,255,0) 58%),rgba(255,255,255,.34);
  box-shadow:inset 0 1px 1px rgba(255,255,255,.95),inset 0 -2px 6px rgba(0,162,255,.2),inset 0 0 0 1px rgba(255,255,255,.5),0 6px 16px -6px rgba(0,70,140,.45)}
/* Тёмная тема: не молочная белая клякса, а прохладное стекло с голубым
   свечением по нижней кромке — тот же язык, что у шейдера, но бесплатно. */
.nimbus-nav[data-tone="dark"] .nimbus-drop{
  background:radial-gradient(105% 120% at 34% 8%,rgba(255,255,255,.42),rgba(255,255,255,.05) 52%,rgba(255,255,255,0) 70%),
    linear-gradient(180deg,rgba(126,192,255,.30),rgba(44,102,200,.22));
  box-shadow:inset 0 1px 1px rgba(255,255,255,.62),inset 0 0 0 1px rgba(255,255,255,.34),inset 0 -3px 9px rgba(0,162,255,.26),
    0 6px 14px -8px rgba(0,0,0,.55)}
.nimbus-nav[data-gl="off"] .nimbus-drop{display:block;animation:nvBreath 7s ease-in-out infinite}
@keyframes nvBreath{0%,100%{opacity:.9}50%{opacity:1}}
/* Волна от тапа: отдельный узел, живёт 0.62 с, анимируются только
   transform/opacity — главный поток в этом не участвует. */
.nimbus-rip{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;pointer-events:none;z-index:-1;
  background:radial-gradient(closest-side,rgba(190,228,255,.9),rgba(120,190,255,0) 72%);animation:nvRip .62s cubic-bezier(.2,.7,.3,1) both;will-change:transform,opacity}
@keyframes nvRip{0%{transform:scale(.35);opacity:.6}60%{opacity:.28}100%{transform:scale(7);opacity:0}}
.nimbus-item{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;gap:8px;height:42px;padding:0 16px;border:0;border-radius:999px;background:none;color:var(--n-fg-soft);
  font-family:inherit;font-weight:500;font-size:14px;line-height:1;letter-spacing:-.01em;text-decoration:none;cursor:pointer;transition:color .25s}
.nimbus-item:hover,.nimbus-item[aria-current="page"]{color:var(--n-fg)}
.nimbus-item[aria-disabled="true"]{cursor:default}
.nimbus-item:focus-visible{outline:2px solid #00A2FF;outline-offset:2px}
.nv-ico{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;vertical-align:middle}
.nv-ico svg{display:block;width:100%;height:100%}
/* Иконка не должна анимироваться в собственной системе координат: ресемплинг
   SVG при каждом кадре давал «мыло» и лишнюю работу композитору на таб-баре. */
.nv-ico svg{will-change:auto}
.nv-ico svg{transition:transform .45s cubic-bezier(.3,1.6,.5,1)}
.nimbus-item[aria-current="page"] .nv-ico svg{transform:translateY(-1px) scale(1.08)}
.nv-door{fill:transparent}
.nv-ico[data-fx="pop"] svg{animation:nvPop .5s cubic-bezier(.3,1.6,.5,1) both}
@keyframes nvPop{0%{transform:scale(.72)}60%{transform:scale(1.2)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="plane"] svg{animation:nvPlane 1.15s cubic-bezier(.55,0,.3,1) both}
@keyframes nvPlane{0%{transform:none}12%{transform:translate(-3px,2px) rotate(7deg)}42%{transform:translate(64px,-26px) rotate(-24deg) scale(.9);opacity:0}43%{transform:translate(-60px,16px) rotate(-12deg) scale(.9);opacity:0}58%{opacity:1}80%{transform:translate(3px,-1px) rotate(2deg)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="plane"]::after{content:"";position:absolute;left:55%;top:48%;height:2px;width:46px;border-radius:2px;transform-origin:0 50%;
  background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.95));animation:nvTrail 1.15s ease-out both;pointer-events:none}
@keyframes nvTrail{0%,8%{opacity:0;transform:rotate(-22deg) scaleX(0)}30%{opacity:.9;transform:rotate(-22deg) scaleX(1)}55%,100%{opacity:0;transform:rotate(-22deg) translateX(30px) scaleX(.2)}}
.nv-ico[data-fx="drop"] svg{animation:nvDrop .95s cubic-bezier(.4,0,.3,1) both;transform-origin:50% 100%}
@keyframes nvDrop{0%{transform:translateY(-1px)}26%{transform:translateY(-13px) scale(.88,1.12)}46%{transform:translateY(3px) scale(1.3,.68)}62%{transform:translateY(-3px) scale(.92,1.08)}80%{transform:translateY(0) scale(1.04,.97)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="drop"]::before,.nv-ico[data-fx="drop"]::after{content:"";position:absolute;bottom:0;left:50%;width:4px;height:4px;margin-left:-2px;border-radius:50%;background:currentColor;opacity:0;pointer-events:none}
.nv-ico[data-fx="drop"]::before{animation:nvSplashL .95s ease-out both}
.nv-ico[data-fx="drop"]::after{animation:nvSplashR .95s ease-out both}
@keyframes nvSplashL{0%,44%{opacity:0;transform:none}50%{opacity:.9;transform:translate(-5px,-6px)}75%,100%{opacity:0;transform:translate(-11px,1px) scale(.4)}}
@keyframes nvSplashR{0%,44%{opacity:0;transform:none}50%{opacity:.9;transform:translate(5px,-7px)}75%,100%{opacity:0;transform:translate(12px,1px) scale(.4)}}
.nv-ico[data-fx="spin"] svg{animation:nvSpin 1s cubic-bezier(.2,.75,.25,1) both}
@keyframes nvSpin{0%{transform:perspective(80px) rotateY(0)}100%{transform:perspective(80px) rotateY(360deg) translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="glow"] svg{animation:nvHop .8s cubic-bezier(.3,1.4,.5,1) both;transform-origin:50% 100%}
@keyframes nvHop{0%{transform:none}30%{transform:translateY(-5px) scale(1.04,.96)}55%{transform:translateY(0) scale(1.12,.88)}75%{transform:translateY(-2px) scale(.98,1.04)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="glow"] .nv-door{animation:nvDoor 1.3s ease both}
@keyframes nvDoor{0%{fill:transparent}30%{fill:#FFF3A8}100%{fill:rgba(126,232,255,.6)}}
.nv-ico[data-fx="wave"] svg{animation:nvWave .9s ease-in-out both;transform-origin:50% 92%}
@keyframes nvWave{0%{transform:none}20%{transform:rotate(-15deg)}40%{transform:rotate(12deg)}60%{transform:rotate(-8deg)}80%{transform:rotate(4deg)}100%{transform:translateY(-1px) scale(1.08)}}
/* Нижняя панель приложения — это таб-бар: подписи не нужны ни на одной ширине.
   Раньше они скрывались только до 520px, и на десктопе панель распухала до
   671px (шире контентной колонки в 600px) и расползалась на пол-экрана. */
.nimbus-nav[data-labels="off"] .nimbus-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.nimbus-nav[data-compact="true"] .nimbus-item{padding:0 13px}
.nimbus-nav[data-compact="true"] .nimbus-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:520px){.nimbus-nav:not([data-compact="false"]) .nimbus-item{padding:0 13px;min-width:46px}.nimbus-nav:not([data-compact="false"]) .nimbus-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}}
@media (prefers-reduced-motion:reduce){.nv-ico svg,.nv-ico::before,.nv-ico::after,.nv-door{animation:none!important;transition:none}}
`;

/* ---------- the water shader ---------- */
const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;
/* Precision is kept at mediump on purpose: the whole canvas moves with the
   navbar, so thin-film interference / caustics shimmered visibly on retina
   and cost a lot on weak mobile GPUs. */
const FRAG = `precision mediump float;
uniform vec2 uRes;uniform float uDpr;uniform float uTime;uniform vec4 uPill;
uniform vec4 uBlob[6];uniform float uSy[6];uniform vec4 uRip[6];uniform vec3 uMouse;uniform float uDark;uniform float uAmb;
float sdRB(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float sdCap(vec2 p,vec4 B,float sy){p-=B.xy;p.y/=sy;p.x=max(abs(p.x)-B.z,0.);return(length(p)-B.w)*min(1.,sy);}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float dropD(vec2 p){float d=1e4;for(int i=0;i<6;i++){if(uBlob[i].w>.5){d=smin(d,sdCap(p,uBlob[i],uSy[i]),13.);}}return d;}
float pillD(vec2 p){vec2 h=uPill.zw*.5;return sdRB(p-uPill.xy-h,h,h.y);}
float lens(float d,float w){float t=clamp(-d/w,0.,1.);return sqrt(1.-(1.-t)*(1.-t));}
float waves(vec2 p){float w=0.;
 for(int i=0;i<6;i++){vec4 R=uRip[i];if(R.w>0.){float x=length(p-R.xy)-R.z*240.;w+=R.w*exp(-R.z*1.7)*sin(x*.3)*exp(-x*x/700.);}}
 vec2 m=p-uMouse.xy;w+=uMouse.z*3.6*exp(-dot(m,m)/1000.);
 w+=uAmb*(sin(p.x*.05+uTime*1.2)*.45+sin(p.x*.13-uTime*.85+p.y*.2)*.25);return w;}
float H(vec2 p){float dp=pillD(p);return lens(dp,uPill.w*.36)*2.4+lens(dropD(p),11.)*7.5+waves(p)*smoothstep(0.,7.,-dp);}
void main(){
 vec2 p=vec2(gl_FragCoord.x,uRes.y*uDpr-gl_FragCoord.y)/uDpr;
 float dp=pillD(p);float dd=dropD(p);
 float h0=H(p);vec3 n=normalize(vec3(h0-H(p+vec2(1.,0.)),h0-H(p+vec2(0.,1.)),1.));
 vec3 V=vec3(0.,0.,1.);
 float spec=pow(max(dot(reflect(-normalize(vec3(-.45,-.8,.85)),n),V),0.),70.);
 float spec2=pow(max(dot(reflect(-normalize(vec3(.6,.75,.7)),n),V),0.),22.)*.3;
 float fres=clamp((1.-n.z)*4.,0.,1.);
 /* one fixed cool white, no iridescence: a stable glass look without chroma noise */
 vec3 irid=mix(vec3(.78,.90,1.),vec3(1.),fres);
 float pm=smoothstep(1.,-1.,dp);float dm=smoothstep(1.,-1.,dd)*smoothstep(1.,-2.,dp);
 float sh=smoothstep(9.,-9.,dropD(p-vec2(0.,5.)))*(1.-dm)*pm*(.11+.07*uDark);
 vec3 c=vec3(0.,.14,.36)*sh;float a=sh;
 float pa=clamp(pm*(fres*.5+spec*.9+spec2),0.,1.);
 c=irid*pa+c*(1.-pa);a=pa+a*(1.-pa);
 float th=lens(dd,11.);
 vec3 tint=mix(vec3(.80,.95,1.),vec3(.55,.82,1.),uDark);
 float body=.5+.5*clamp(-n.y*3.,-1.,1.);
 float da=dm*(.26+.14*body)*(1.-.35*uDark);vec3 dc=mix(tint,vec3(1.),body*.6);
 float la=dm*(1.-smoothstep(0.,8.,-dd))*.22;
 vec3 lc=mix(vec3(0.,.42,.78),vec3(.1,.55,.95),uDark);dc=lc*la+dc*da*(1.-la);da=la+da*(1.-la);
 /* crescent highlight on the lit shoulder of the body — uses the exact slope
    of the lens height field, so it follows the blob smoothly (no steps) */
 float cres=dm*smoothstep(.35,.95,n.y)*smoothstep(0.,4.,-dd);
 la=cres*.55;dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=clamp(dm*(spec*1.2+spec2*.5),0.,1.);dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=dm*smoothstep(-2.,0.,dd)*.4;dc=mix(vec3(1.),irid,.35)*la+dc*(1.-la);da=la+da*(1.-la);
 c=dc+c*(1.-da);a=da+a*(1.-da);
 gl_FragColor=vec4(c,a);
}`;

function makeState() {
  return {
    a: { x: 0, v: 0 },
    b: { x: 0, v: 0 },
    sy: { s: 1, v: 0 },
    lead: 0,
    lagFrom: 0,
    sats: [],
    rips: [],
    t: { x: 0, cy: 0, q: 0, r: 21 },
    q: 0,
    mouse: { x: 0, y: 0, s: 0, on: false },
    moving: false,
    split: false,
    ready: false,
    w: 0,
    h: 0,
    visible: true,
    reduce: false,
    raf: 0,
    last: 0,
    time: 0,
    dpr: 1,
    idleAt: 0,
    sig: "",
    glc: null,
  };
}

/* Fingerprint of everything the shader output depends on. */
function frameMoved(s, dpr) {
  var key = [
    Math.round(s.a.x * 4), Math.round(s.b.x * 4), Math.round(s.q * 4),
    Math.round(s.t.r * 4), Math.round(s.t.cy * 4), Math.round(s.sy.s * 1000),
    s.sats.length,
    Math.round(s.mouse.x * 4), Math.round(s.mouse.y * 4), Math.round(s.mouse.s * 100),
    s.rips.length, Math.round(s.time * 24), Math.round(dpr * 100), s.w, s.h,
  ].join(",");
  if (key === s.sig) return false;
  s.sig = key;
  return true;
}

/* Neck thinning factor shared by the draw loop and the physics (they used to
   compute it slightly differently, so the visible blob and the droplet
   trigger disagreed). */
function thinOf(sep, q, r) {
  return Math.min(sep / (2 * (q + r) || 1), 1);
}

function initGL(canvas) {
  var gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  var sh = function (type, src) {
    var s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  // mediump is what the FRAG source asks for; the highp variant is only a
  // fallback for devices where the mediump compile fails.
  var vs = sh(gl.VERTEX_SHADER, VERT);
  var fs = sh(gl.FRAGMENT_SHADER, FRAG);
  if (!fs) fs = sh(gl.FRAGMENT_SHADER, FRAG.replace("precision mediump float;", "precision highp float;"));
  if (!vs || !fs) return null;
  var p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  gl.useProgram(p);
  var buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(p, "a");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  var u = {};
  var names = ["uRes", "uDpr", "uTime", "uPill", "uBlob", "uSy", "uRip", "uMouse", "uDark", "uAmb"];
  for (var ni = 0; ni < names.length; ni++) u[names[ni]] = gl.getUniformLocation(p, names[ni]);
  return { gl: gl, u: u };
}

function supportsRefraction() {
  if (typeof window === "undefined" || typeof CSS === "undefined") return false;
  var ua = navigator.userAgent;
  if (/Firefox\//.test(ua) || !/Chrome\/|Chromium\/|Edg\//.test(ua)) return false;
  if (!(CSS.supports && CSS.supports("backdrop-filter", "url(#a)"))) return false;
  /* A backdrop-filter with an SVG filter forces the compositor to re-run the
     displacement map over the moving area on every frame and breaks layer
     caching for everything behind the bar (long pages scrolled very badly).
     It is pure decoration on top of the shader, so it stays off unless
     explicitly requested with refract. */
  return false;
}

export function LiquidNavbar(_ref) {
  var items = _ref.items || DEFAULT_ITEMS;
  var defaultActive = _ref.defaultActive || 0;
  var active = _ref.active;
  var onChange = _ref.onChange;
  var tone = _ref.tone || "light";
  var compact = _ref.compact;
  var hideLabels = _ref.hideLabels;
  var sound = _ref.sound || false;
  var className = _ref.className;
  var style = _ref.style;
  /* water="css" (по умолчанию) рисует подсветку обычным DOM-элементом:
     анимация уходит на композитор, главный поток свободен.
     water="webgl" — прежний жидкий шейдер. A/B на одном и том же тапе:
     шейдер давал 39 long task'ов и ~3 с блокировки на переход (15 fps),
     CSS-режим — 0–4 задачи и стабильные 60 fps. */
  var water = _ref.water === "webgl" ? "webgl" : "css";

  var _React$useState = React.useState(defaultActive);
  var inner = _React$useState[0];
  var setInner = _React$useState[1];
  var current = active !== undefined ? active : inner;
  var navRef = React.useRef(null);
  var canvasRef = React.useRef(null);
  var dropRef = React.useRef(null);
  var itemRefs = React.useRef([]);
  var iconRefs = React.useRef([]);
  var audio = React.useRef(null);
  var st = React.useRef(makeState());
  var _React$useState2 = React.useState(water === "webgl" ? "on" : "off");
  var gl = _React$useState2[0];
  var setGl = _React$useState2[1];
  var _React$useState3 = React.useState(false);
  var refract = _React$useState3[0];
  var setRefract = _React$useState3[1];
  var _React$useState4 = React.useState({ i: -1, n: 0 });
  var fx = _React$useState4[0];
  var setFx = _React$useState4[1];
  var dark = tone === "dark" ? 1 : 0;
  var darkRef = React.useRef(dark);
  darkRef.current = dark;

  /* ---- drawing ---- */
  var draw = React.useCallback(function () {
    var s = st.current;
    var T = s.t;
    /* Use the geometry the current frame is actually drawn with: reading the
       target width (T.q) here replayed the previous frame, so during a jump
       the pill drew the old blob and the CSS-width formula below produced a
       second, wider drop — the "doubled / lagging" highlight. */
    var sep = Math.abs(s.a.x - s.b.x);
    var thin = thinOf(sep, s.q, T.r);
    var r = T.r * (1 - 0.3 * thin);
    if (s.glc) {
      var g = s.glc.gl;
      var u = s.glc.u;
      var cv = canvasRef.current;
      /* Derive the ratio from the real backing store: a stale/rounded dpr made
         the shader's pill disagree with the CSS layout and the blobs appeared
         offset ("ghost" highlight). */
      var dpr = cv && cv.width && s.w > 0 ? cv.width / (s.w + PAD * 2) : 1;
      var moved = frameMoved(s, dpr);
      if (moved || s.dirty) {
        s.dirty = false;
      } else {
        /* Nothing changed: the frame on the canvas is still valid. Re-issuing
           the draw every rAF is what made this bar expensive — on devices
           where a shader draw goes through an emulated GL layer (WebViews,
           emulators) one redundant full-canvas draw per frame is enough to
           cost 10x the frame budget. */
        return;
      }
      g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight);
      g.uniform2f(u.uRes, s.w + PAD * 2, s.h + PAD * 2);
      g.uniform1f(u.uDpr, dpr);
      g.uniform1f(u.uTime, s.time);
      g.uniform4f(u.uPill, PAD, PAD, s.w, s.h);
      var blobs = new Float32Array(24);
      var sy = new Float32Array(6);
      sy.fill(1);
      var head = s.lead === 0 ? s.a : s.b;
      var tail = s.lead === 0 ? s.b : s.a;
      blobs.set([head.x, T.cy, s.q * (1 - 0.25 * thin), T.r * (1 - 0.12 * thin), tail.x, T.cy, s.q * (1 - 0.8 * thin), T.r * (1 - 0.5 * thin)], 0);
      sy[0] = s.sy.s;
      sy[1] = s.sy.s;
      s.sats.slice(0, 4).forEach(function (d, i) {
        blobs.set([d.x, d.y, 0, d.r], 8 + i * 4);
      });
      g.uniform4fv(u.uBlob, blobs);
      g.uniform1fv(u.uSy, sy);
      var rips = new Float32Array(24);
      s.rips.slice(-6).forEach(function (p, i) {
        rips.set([p.x, p.y, p.age, p.amp], i * 4);
      });
      g.uniform4fv(u.uRip, rips);
      g.uniform3f(u.uMouse, s.mouse.x, s.mouse.y, s.mouse.s);
      g.uniform1f(u.uDark, darkRef.current);
      g.uniform1f(u.uAmb, s.reduce ? 0 : 1);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.drawArrays(g.TRIANGLES, 0, 3);
    } else if (dropRef.current) {
      /* Только transform: элемент уже на своём слое, поэтому браузер не
         пересчитывает layout и не перерисовывает бар — это чистая работа
         композитора. Раньше здесь менялась ещё и width, а изменение ширины
         каждый кадр заставляло перекладывать всю панель (главный источник
         «дёрганья» на слабых устройствах). Базовая ширина задаётся один раз
         в measure(), растяжение выражается через scaleX. */
      var left = Math.min(s.a.x, s.b.x) - s.q - r - PAD;
      var width = sep + 2 * (s.q + r);
      var base = 2 * (s.q + T.r);
      var k = base > 0.5 ? Math.max(0.2, width / base) : 1;
      dropRef.current.style.transform =
        "translate3d(" + left.toFixed(2) + "px,0,0) scaleX(" + k.toFixed(4) + ") scaleY(" + s.sy.s.toFixed(4) + ")";
    }
  }, []);

  /* ---- physics ---- */
  var step = React.useCallback(function (dt, now) {
    var s = st.current;
    var T = s.t;
    s.time += dt;
    s.q += (T.q - s.q) * Math.min(1, dt * 12);
    s.dpr += (Math.min(window.devicePixelRatio || 1, 2) - s.dpr) * Math.min(1, dt * 4);
    var bodies = [s.a, s.b];
    var still = true;
    if (s.reduce) {
      s.a.x = s.b.x = T.x; s.a.v = s.b.v = 0; s.sy.s = 1; s.sats = [];
    } else {
      bodies.forEach(function (B, i) {
        var lead = i === s.lead;
        var k = lead ? 210 : 72;
        var c = lead ? 25 : 13;
        var f = !lead && now < s.lagFrom ? 0.08 : 1;
        B.v += (k * (T.x - B.x) - c * B.v) * dt * f;
        B.x += B.v * dt;
        var lo = PAD + 6 + s.q + T.r - 3;
        var hi = PAD + s.w - 6 - s.q - T.r + 3;
        if (B.x < lo || B.x > hi) {
          s.sy.v -= Math.min(Math.abs(B.v), 900) * 0.0016;
          B.x = Math.max(lo, Math.min(hi, B.x));
          B.v *= -0.25;
        }
        if (Math.abs(T.x - B.x) > 0.3 || Math.abs(B.v) > 3) still = false;
      });
      var L = bodies[s.lead];
      var syT = 1 - 0.2 * Math.min(Math.abs(L.v) / 1500, 1);
      s.sy.v += (280 * (syT - s.sy.s) - 9 * s.sy.v) * dt;
      s.sy.s += s.sy.v * dt;
      if (Math.abs(s.sy.s - 1) > 0.002 || Math.abs(s.sy.v) > 0.02) still = false;
      /* Break the neck when the head has pulled away from the tail. The tails
         are *narrower* than the head, so the gap has to be measured with
         each body's own half-width — measuring both with T.q spawned droplets
         in the same frame as every tap, next to an unbroken blob. */
      var sep = Math.abs(s.a.x - s.b.x);
      var qH = s.q * (1 - 0.25 * thinOf(sep, s.q, T.r));
      var qT = s.q * (1 - 0.8 * thinOf(sep, s.q, T.r));
      if (!s.split && s.moving && sep - qH - qT > 6) {
        s.split = true;
        var lo2 = bodies[1 - s.lead];
        var hi2 = bodies[s.lead];
        [0.3, 0.5, 0.72].forEach(function (t, j) {
          s.sats.push({
            x: lo2.x + (hi2.x - lo2.x) * t + (Math.random() - 0.5) * 6,
            y: T.cy + (Math.random() - 0.5) * 10,
            vx: (lo2.v + hi2.v) * 0.45,
            vy: (Math.random() - 0.5) * 60,
            r: 5 + Math.random() * 3 - j * 0.5,
            k: 70 + Math.random() * 90,
          });
        });
      }
      s.sats = s.sats.filter(function (d) {
        d.vx += (d.k * (T.x - d.x) - 9 * d.vx) * dt;
        d.vy += (90 * (T.cy - d.y) - 7 * d.vy) * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.x = Math.max(PAD + 8 + d.r, Math.min(PAD + s.w - 8 - d.r, d.x));
        d.y = Math.max(T.cy - T.r + d.r, Math.min(T.cy + T.r - d.r, d.y));
        if (Math.abs(T.x - d.x) < T.q + T.r * 0.5) d.r -= dt * 26;
        return d.r > 0.6;
      });
      if (s.sats.length) still = false;
    }
    if (s.moving && still) {
      s.moving = false;
      if (s.split || !s.reduce) s.rips.push({ x: T.x, y: T.cy, age: 0, amp: s.split ? 1.2 : 0.7 });
    }
    s.rips.forEach(function (p) { p.age += dt; });
    s.rips = s.rips.filter(function (p) { return p.age < 2.4; });
    var target = s.mouse.on ? 1 : 0;
    s.mouse.s += (target - s.mouse.s) * Math.min(1, dt * 7);
  }, []);

  var loop = React.useCallback(function () {
    var s = st.current;
    if (s.raf) return;
    s.last = performance.now();
    /* Timeout-driven pump instead of a requestAnimationFrame ping-pong: chaining
       rAF from inside an rAF callback forces the browser to serve an extra vsync
       before the next callback, which halves the effective rate and makes every
       tap visible as a hitch. A ~60 Hz timeout wakes the loop, and the rAF
       *inside* the tick only schedules the paint. */
    var queued = false;
    var schedule = function (ms) {
      if (queued) return;
      queued = true;
      s.raf = setTimeout(function () { queued = false; raf(function (n) { pump(n); }); }, ms);
    };
    var raf = function (cb) {
      if (typeof window.requestAnimationFrame === "function") return window.requestAnimationFrame(cb);
      return setTimeout(function () { cb(performance.now()); }, 16);
    };
    var pump = function (now) {
      s.raf = 0;
      var dt = Math.min((now - s.last) / 1000, 1 / 30);
      s.last = now;
      var busy = s.moving || s.rips.length || s.sats.length || s.mouse.s > 0.01;
      /* The resting "water" used to keep redrawing 24 frames a second forever.
         That constant canvas update keeps the compositor busy on the same main
         thread as scrolling and taps, and it is the single biggest reason the
         bar felt laggy while idle. After 1.2 s without interaction we freeze on
         the last drawn frame and simply stop scheduling; any pointer move, tap
         or geometry change calls loop() again. */
      var resting = !busy && s.lastAct && now - s.lastAct > 1200;
      if (resting || (s.reduce && !busy)) { s.raf = 0; return; }
      var due = busy || !s.idleAt || now - s.idleAt >= 1000 / 24;
      if (due) {
        s.idleAt = busy ? 0 : now;
        step(dt, now);
        draw();
      }
      /* CSS-режим не рисует «живой» отражения-фон, поэтому как только пружина
         встала — останавливаемся сразу: ноль работы в главном потоке в покое.
         Мерцание подсветки в покое отдано CSS-анимации на композиторе. */
      if (!s.glc && !busy) { s.raf = 0; return; }
      if (s.visible) schedule(busy ? 12 : 1000 / 24);
      else s.raf = 0;
    };
    pump(performance.now());
  }, [draw, step]);

  /* Every change of the active item used to restart select() → setFx() →
     re-render → measure() → loop() while a previous rAF was still pending, so
     several ticks could run with the same "now" (dt=0) and the physics slept
     for a frame — the drop stuttered. One shared, guarded loop fixes that. */
  var stop = React.useCallback(function () {
    var s = st.current;
    if (s.raf) {
      clearTimeout(s.raf);
      cancelAnimationFrame(s.raf);
    }
    s.raf = 0;
  }, []);

  /* ---- layout ---- */
  var measure = React.useCallback(function () {
    var nav = navRef.current;
    var el = itemRefs.current[current];
    if (!nav || !el) return;
    var s = st.current;
    /* offsetWidth/offsetTop are rounded to integers, so every item change
       nudged the blob by a fraction of a pixel and (worse) the ResizeObserver
       below re-seeded the whole drop whenever sub-pixel rounding changed the
       width. Measure with fractional rects instead. */
    var navBox = nav.getBoundingClientRect();
    var itemBox = el.getBoundingClientRect();
    if (!navBox.width || !itemBox.height) return;
    /* Skip the whole canvas resize dance when geometry is unchanged: assigning
       cv.width reallocates the drawing buffer, and doing that on every tap was
       making the first frames of the animation hitch. */
    if (s.ready && Math.abs(navBox.width - s.w) < 0.5 && Math.abs(navBox.height - s.h) < 0.5) {
      var samesame = Math.abs(PAD + (itemBox.left - navBox.left) + itemBox.width / 2 - s.t.x) < 0.5;
      if (samesame && Math.abs(itemBox.height / 2 - s.t.r) < 0.5) return;
    }
    s.w = navBox.width;
    s.h = navBox.height;
    var T = s.t;
    T.r = itemBox.height / 2;
    T.q = Math.max(0, itemBox.width / 2 - T.r);
    T.cy = PAD + (itemBox.top - navBox.top) + itemBox.height / 2;
    var nx = PAD + (itemBox.left - navBox.left) + itemBox.width / 2;
    if (!s.ready) {
      s.a.x = s.b.x = nx;
      s.q = T.q;
      s.ready = true;
    } else if (Math.abs(nx - T.x) > 0.5) {
      s.lead = Math.abs(nx - s.a.x) <= Math.abs(nx - s.b.x) ? 0 : 1;
      s.lagFrom = performance.now() + 70;
      s.moving = true;
      s.split = false;
    }
    T.x = nx;
    var cv = water === "webgl" ? canvasRef.current : null;
    if (!cv && dropRef.current) {
      /* Базовая ширина «капли» = покоящийся размер пилюли активного пункта.
         Дальше она не меняется — растяжение идёт через scaleX. */
      var bw = 2 * (T.q + T.r);
      if (Math.abs((parseFloat(dropRef.current.dataset.w) || 0) - bw) > 0.5) {
        dropRef.current.dataset.w = String(bw);
        dropRef.current.style.width = bw + "px";
      }
    }
    if (cv) {
      /* 1.5 is plenty for a soft, translucent liquid highlight (the silhouette
         is never a crisp edge) and it is ~1.8x cheaper in fragments than 2.0
         on the phones that actually struggle here. */
      var dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      var W = Math.round((s.w + PAD * 2) * dpr) / dpr;
      var Hh = Math.round((s.h + PAD * 2) * dpr) / dpr;
      var pw = Math.round(W * dpr);
      var ph = Math.round(Hh * dpr);
      /* A canvas resize reallocates the drawing buffer (and can drop the GL
         context on iOS). Only do it when the rounded size really changed. */
      if (cv.width !== pw || cv.height !== ph) {
        cv.width = pw;
        cv.height = ph;
      }
      if (cv.style.width !== W + "px") cv.style.width = W + "px";
      if (cv.style.height !== Hh + "px") cv.style.height = Hh + "px";
    }
    loop();
  }, [current, loop, water]);

  React.useEffect(function () {
    setRefract(supportsRefraction());
    var s = st.current;
    s.reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : false;
    var cv = water === "webgl" ? canvasRef.current : null;
    if (water === "webgl") {
      s.glc = cv ? initGL(cv) : null;
      if (!s.glc) setGl("off");
    } else {
      s.glc = null;
      setGl("off");
    }
    var lost = function (e) { e.preventDefault(); s.glc = null; setGl("off"); };
    if (cv) cv.addEventListener("webglcontextlost", lost);
    var io = new IntersectionObserver(function (_ref2) {
      var e = _ref2[0];
      s.visible = e.isIntersecting; if (s.visible) loop();
    });
    if (navRef.current) io.observe(navRef.current);
    var vis = function () { s.visible = document.visibilityState === "visible"; if (s.visible) loop(); };
    document.addEventListener("visibilitychange", vis);
    return function () {
      if (cv) cv.removeEventListener("webglcontextlost", lost);
      io.disconnect();
      document.removeEventListener("visibilitychange", vis);
      stop();
    };
  }, [loop, stop, water]);

  React.useLayoutEffect(function () { measure(); }, [measure, items.length, compact]);
  var measureRef = React.useRef(measure);
  measureRef.current = measure;
  React.useEffect(function () {
    var lastW = -1;
    var lastH = -1;
    var ro = new ResizeObserver(function () {
      var nav = navRef.current;
      if (!nav) return;
      var b = nav.getBoundingClientRect();
      /* Only a real size change re-seeds the blob; the old code reset
         st.ready on every observed width wobble, which re-snapped the drop
         and made it look doubled for a frame. */
      if (Math.abs(b.width - lastW) > 0.5 || Math.abs(b.height - lastH) > 0.5) {
        lastW = b.width;
        lastH = b.height;
        measureRef.current();
      }
    });
    if (navRef.current) ro.observe(navRef.current);
    return function () { ro.disconnect(); };
  }, []);
  React.useEffect(function () { loop(); }, [tone, loop]);

  /* Close language switch, window resize, font loading: the pill geometry
     depends on the labels, so re-measure when they can have changed. */
  React.useEffect(function () {
    var onResize = function () { st.current.ready = false; measureRef.current(); };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { measureRef.current(); }).catch(function () {});
    return function () {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  /* ---- interaction ---- */
  var local = function (clientX, clientY) {
    var r = navRef.current.getBoundingClientRect();
    return { x: clientX - r.left + PAD, y: clientY - r.top + PAD };
  };
  var ripple = function (x, y, amp) {
    var s = st.current;
    if (s.reduce) return;
    s.lastAct = performance.now();
    if (s.glc) {
      s.rips.push({ x: x, y: y, age: 0, amp: amp });
      loop();
      return;
    }
    /* CSS-режим: волна — обычный элемент с CSS-анимацией. После вставки узла
       в главном потоке делать нечего: кадры рисует композитор. */
    var nav = navRef.current;
    if (!nav) return;
    var el = document.createElement("span");
    el.className = "nimbus-rip";
    el.setAttribute("aria-hidden", "true");
    el.style.left = x - PAD + "px";
    el.style.top = y - PAD + "px";
    nav.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 640);
  };
  var iconCenter = function (i) {
    var el = iconRefs.current[i];
    if (!el) return null;
    var b = el.getBoundingClientRect();
    return local(b.left + b.width / 2, b.top + b.height / 2);
  };
  var plip = function () {
    if (!sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      var ctx = audio.current;
      if (!ctx) {
        ctx = new AC();
        audio.current = ctx;
      }
      var t = ctx.currentTime;
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(420 + Math.random() * 80, t);
      o.frequency.exponentialRampToValueAtTime(1500, t + 0.07);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.18);
    } catch (e) {}
  };

  var select = function (i) {
    if (items[i] && items[i].disabled) return;
    st.current.lastAct = performance.now();
    var kind = items[i] ? (items[i].fx || (items[i].icon ? "pop" : "none")) : "none";
    setFx(function (f) { return { i: i, n: f.n + 1 }; });
    plip();
    var c = iconCenter(i);
    if (c && kind === "drop") setTimeout(function () { return ripple(c.x, st.current.t.cy, 1.4); }, 430);
    if (c && kind === "plane") ripple(c.x, c.y, 0.6);
    if (i !== current) {
      if (active === undefined) setInner(i);
      if (onChange) onChange(i, items[i]);
    }
  };

  var onKeyDown = function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    var n = (current + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
    select(n);
    if (itemRefs.current[n]) itemRefs.current[n].focus();
  };

  var onMove = function (e) {
    if (e.pointerType !== "mouse") return;
    var p = local(e.clientX, e.clientY);
    var s = st.current;
    s.lastAct = performance.now();
    s.mouse.x = p.x;
    s.mouse.y = p.y;
    s.mouse.on = true;
    loop();
  };

  var containerClass = ["nimbus-nav", className].filter(Boolean).join(" ");

  return (
    <nav
      ref={navRef}
      className={containerClass}
      data-tone={tone}
      data-gl={gl}
      data-compact={compact === undefined ? undefined : String(compact)}
      data-labels={hideLabels ? "off" : undefined}
      data-refract={refract ? "on" : "off"}
      aria-label="Main"
      onKeyDown={onKeyDown}
      onPointerMove={onMove}
      onPointerLeave={function () { st.current.mouse.on = false; loop(); }}
      /* onPointerDown used to send the same 0.8-amplitude ripple that the
         click → select() path sends, plus a second one for plane/drop items:
         two waves overlapped on every tap and the highlight visibly "doubled".
         The wave now belongs to select() only. */
      style={style}
    >
      <style dangerouslySetInnerHTML={{ __html: NIMBUS_CSS }} />
      <span className="nimbus-glass" aria-hidden="true" />
      <canvas className="nimbus-water" ref={canvasRef} aria-hidden="true" />
      <span className="nimbus-drop" ref={dropRef} aria-hidden="true" />
      {items.map(function (it, i) {
        var kind = it.fx || "pop";
        var playing = fx.i === i && kind !== "none";
        var props = {
          ref: function (el) { itemRefs.current[i] = el; },
          className: "nimbus-item",
          "aria-current": i === current ? "page" : undefined,
          onClick: function (e) {
            /* ГЛАВНАЯ причина «зависаний при переключении раздела»: это
               настоящий <a href>, и без preventDefault браузер после клика
               выполнял полную навигацию документа — React Router успевал
               отрисовать новый экран, а затем страница целиком
               перезагружалась (Frame::Detach ~270 мс, повторный парсинг
               HTML, заново бутстрап React и запросы API). Выглядело как
               зависание с рывком.
               Гасим только «обычный» левый клик: Ctrl/Cmd/Shift/Alt и
               средняя кнопка должны по-прежнему открывать ссылку в новой
               вкладке. */
            if (e) {
              var native = e.nativeEvent || e;
              var plain =
                (native.button === undefined || native.button === 0) &&
                !native.metaKey && !native.ctrlKey && !native.shiftKey && !native.altKey;
              if (plain && e.preventDefault) e.preventDefault();
            }
            select(i);
          },
        };
        /* Native controls: buttons keep firing onClick, links also navigate
           (the SPA route change is handled by the parent's onChange; the
            native navigation is suppressed above unless a modifier is held). */
        var content = (
          <>
            {it.icon && (
              <span className="nv-ico" key={playing ? fx.n : 0} data-fx={playing ? kind : undefined} ref={function (el) { iconRefs.current[i] = el; }}>
                {it.icon}
              </span>
            )}
            <span className="nimbus-label">{it.label}</span>
          </>
        );
        if (it.disabled) {
          /* Kept focusable for the keyboard, but announcing itself as disabled
             so the pill does not promise a navigation it cannot perform. */
          return <button key={it.label + i} {...props} type="button" aria-label={it.label} aria-disabled="true">{content}</button>;
        }
        if (it.href) {
          return <a key={it.label + i} {...props} href={it.href} aria-label={it.label}>{content}</a>;
        }
        return <button key={it.label + i} {...props} type="button" aria-label={it.label}>{content}</button>;
      })}
    </nav>
  );
}

/** alias for registries that import { Component } */
export var Component = LiquidNavbar;

export default LiquidNavbar;