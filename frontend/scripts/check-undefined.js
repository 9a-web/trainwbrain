// Ищем обращения к идентификаторам, которых нет в области видимости файла.
// Ошибки такого рода («StatTile is not defined») валят экран в рантайме и при
// этом не ломают сборку, поэтому проверяем отдельно.
const fs = require("fs");
const path = require("path");
const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default || require("@babel/traverse");

const GLOBALS = new Set([
  "window","document","console","Math","JSON","Object","Array","String","Number","Boolean",
  "Date","Promise","Map","Set","WeakMap","WeakSet","Symbol","Error","TypeError","RangeError",
  "RegExp","Function","Infinity","NaN","undefined","null","true","false","this","arguments",
  "parseInt","parseFloat","isNaN","isFinite","encodeURIComponent","decodeURIComponent",
  "setTimeout","clearTimeout","setInterval","clearInterval","requestAnimationFrame",
  "cancelAnimationFrame","fetch","AbortController","Intl","globalThis","process","module",
  "require","exports","localStorage","sessionStorage","navigator","location","history",
  "alert","confirm","prompt","URL","URLSearchParams","FormData","Blob","File","FileReader",
  "atob","btoa","structuredClone","queueMicrotask","TextEncoder","TextDecoder","performance",
  "IntersectionObserver","ResizeObserver","MutationObserver","customElements","HTMLElement",
  "CustomEvent","Event","Proxy","Reflect","BigInt","ArrayBuffer","Uint8Array","Image","Audio",
  "getComputedStyle","matchMedia","crypto","screen","scrollTo","scrollBy","innerWidth","innerHeight",
  "Float32Array","Float64Array","Uint16Array","Uint32Array","Int32Array","WebSocket","Notification",
  "indexedDB","speechSynthesis","Worker","OffscreenCanvas","CanvasRenderingContext2D","ImageData",
  "DOMParser","XMLSerializer","CSS","reportError","requestIdleCallback","cancelIdleCallback",
]);

const files = process.argv.slice(2);
let bad = 0;
for (const file of files) {
  const code = fs.readFileSync(file, "utf8");
  const ast = parser.parse(code, { sourceType: "module", plugins: ["jsx", "classProperties", "optionalChaining", "nullishCoalescingOperator", "dynamicImport"] });
  const missing = new Map();
  traverse(ast, {
    ReferencedIdentifier(p) {
      const name = p.node.name;
      if (GLOBALS.has(name)) return;
      if (p.scope.hasBinding(name, true)) return;
      if (!missing.has(name)) missing.set(name, p.node.loc ? p.node.loc.start.line : 0);
    },
  });
  // Использование до объявления (TDZ): `const primary = visible[0]` выше,
  // чем `const visible = ...`. Билд такое пропускает, экран падает целиком
  // («Cannot access 'h' before initialization»).
  const tdz = new Map();
  traverse(ast, {
    Scope(scopePath) {
      for (const [, binding] of Object.entries(scopePath.scope.bindings)) {
        if (!["const", "let", "class"].includes(binding.kind)) continue;
        const declLine = binding.identifier.loc ? binding.identifier.loc.start.line : 0;
        if (!declLine) continue;
        for (const ref of binding.referencePaths) {
          const refLine = ref.node.loc ? ref.node.loc.start.line : 0;
          if (!refLine || refLine >= declLine) continue;
          // Только та же функция: модульная константа, объявленная ниже
          // компонента, инициализируется до первого рендера и TDZ не даёт.
          const refFn = ref.getFunctionParent();
          const declFn = binding.path.getFunctionParent();
          const sameFn = refFn && declFn
            ? refFn.node.start === declFn.node.start
            : refFn === declFn;
          if (!sameFn) continue;
          const name = binding.identifier.name;
          if (!tdz.has(name)) tdz.set(name, `стр. ${refLine} → объявлено в ${declLine}`);
        }
      }
    },
  });

  if (missing.size || tdz.size) {
    bad++;
    console.log(`\n${path.relative("/opt/trainwbrain/frontend", file)}`);
    for (const [name, line] of missing) console.log(`  line ${line}: не определено: ${name}`);
    for (const [name, info] of tdz) console.log(`  использование до объявления: ${name} (${info})`);
  }
}
console.log(bad ? `\nФАЙЛОВ С ОШИБКАМИ: ${bad}` : "неопределённых идентификаторов нет");
process.exit(bad ? 1 : 0);
