/* Рендерим <AiOracle/> через react-dom/server.
   SSR выполняет тело компонента и массивы зависимостей хуков так же, как
   браузер при первом рендере, поэтому TDZ ("Cannot access 'X' before
   initialization") падает здесь ровно так же, как в приложении. */
const path = require("path");
const fs = require("fs");
const Module = require("module");
const babel = require("@babel/core");

const SRC = path.resolve(__dirname, "..", "src");

// "@/x" -> src/x ; css/картинки -> заглушки
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (/\.(css|svg|png|jpe?g|webp|gif)$/.test(request)) {
    return path.join(SRC, "__asset_stub__.js");
  }
  if (request.startsWith("@/")) {
    return origResolve.call(this, path.join(SRC, request.slice(2)), parent, ...rest);
  }
  return origResolve.call(this, request, parent, ...rest);
};
fs.writeFileSync(path.join(SRC, "__asset_stub__.js"), "module.exports = {};");
require.extensions[".css"] = () => {};
// Не оставляем мусор в src/ — стираем заглушку при выходе (и на аварийном пути).
process.on("exit", () => {
  try { fs.unlinkSync(path.join(SRC, "__asset_stub__.js")); } catch { /* no-op */ }
});
process.on("uncaughtException", (e) => {
  try { fs.unlinkSync(path.join(SRC, "__asset_stub__.js")); } catch { /* no-op */ }
  console.error("uncaught:", e.message);
  process.exit(1);
});

// Транспиляция JSX на лету для файлов проекта
const origJs = require.extensions[".js"];
require.extensions[".js"] = function (module, filename) {
  if (filename.includes("node_modules") || filename.includes("__asset_stub__")) {
    return origJs(module, filename);
  }
  const code = fs.readFileSync(filename, "utf8");
  const out = babel.transformSync(code, {
    filename,
    presets: [
      [require.resolve("@babel/preset-env"), { targets: { node: "current" } }],
      [require.resolve("@babel/preset-react"), { runtime: "automatic" }],
    ],
  });
  module._compile(out.code, filename);
};

const React = require("react");
const { renderToString } = require("react-dom/server");
const { MemoryRouter } = require("react-router-dom");

// Сетевые вызовы не нужны: подменяем api-модуль.
const apiPath = require.resolve(path.join(SRC, "api.js"));
require.cache[apiPath] = {
  id: apiPath, filename: apiPath, loaded: true,
  exports: {
    askOracle: async () => ({}),
    applyOracleAction: async () => ({}),
    getOracleContext: async () => ({ me: { telegram_id: 1, name: "Тест" }, clients: [] }),
    getOracleDashboard: async () => ({}),
    getOracleBrief: async () => ({}),
    suggestOracleWorkout: async () => ({}),
    // Чат: сеть в SSR не нужна, но модули обязаны существовать — иначе
    // импорт «oracleChat is not a function» валит первый же экран.
    oracleChat: async () => ({}),
    getOracleAgents: async () => ({ agents: [], tasks: [] }),
    getOracleThreads: async () => ({ threads: [] }),
    getOracleThread: async () => ({ messages: [] }),
    deleteOracleThread: async () => ({ ok: true }),
    default: {},
  },
};

const oracleModule = require(path.join(SRC, "pages/AiOracle.js"));
const AiOracle = oracleModule.default;
/* Статический скан: неопределённые идентификаторы и TDZ. Оба класса ошибок
   проходят сборку, но валят экран в рантайме («StatTile is not defined»,
   «Cannot access 'h' before initialization») — их ловим здесь. */
const { execFileSync } = require("child_process");
const CHECKED = [
  path.join(SRC, "pages/AiOracle.js"),
  path.join(SRC, "components/oracle/OracleChat.js"),
  path.join(SRC, "components/oracle/OracleAnswer.js"),
  path.join(SRC, "components/oracle/blocks.js"),
  path.join(SRC, "components/BgJobFloater.js"),
  path.join(SRC, "hooks/useBackgroundJobs.js"),
];
try {
  execFileSync(process.execPath, [path.join(__dirname, "check-undefined.js"), ...CHECKED],
    { stdio: "pipe" });
  console.log("STATIC OK — неопределённых имён и TDZ нет");
} catch (e) {
  const out = (e.stdout || "").toString() + (e.stderr || "").toString();
  throw new Error("Статическая проверка не прошла:\n" + out.trim());
}

const { WorkoutCards } = oracleModule;

try {
  const html = renderToString(
    React.createElement(MemoryRouter, null, React.createElement(AiOracle))
  );
  if (!html.includes("ИИ-Оракул")) throw new Error("Экран отрисовался без заголовка");
  console.log("SSR OK — экран ИИ-Оракула рендерится, TDZ нет");
  console.log("html length:", html.length);

  // Раскладка должна рендериться теми же классами, что карточки на главном экране.
  const cardsHtml = renderToString(React.createElement(WorkoutCards, {
    cards: [{
      title: "Румынская тяга", subtitle: "Раскладка на рекорд", status: "pending",
      sets_scheme: [{ weight: 50, sets: 3, reps: 12, note: "разминка" }],
      source: "proposal",
    }],
  }));
  for (const cls of ["ex-card", "ex-head", "ex-name", "ex-plan-row", "ex-plan-weight", "ex-plan-scheme"]) {
    if (!cardsHtml.includes(cls)) throw new Error(`В карточке нет класса ${cls}`);
  }
  const plain = cardsHtml.replace(/<!--\s*-->/g, "");
  // Пробелы вокруг единиц и множителя — часть формата («50 кг · 3 × 12»),
  // поэтому сверяем с допуском на пробелы, а не по «50кг»/«3×12».
  const digits = plain.replace(/\s+/g, "");
  if (!plain.includes("Румынская тяга") || !digits.includes("50кг") || !digits.includes("3×12")) {
    throw new Error("В карточке нет данных упражнения/веса/схемы");
  }
  console.log("SSR OK — карточки раскладки используют стили главного экрана");

  // Вкладка «Вопрос» (новый чат): проверяем, что пустое состояние и композер
  // вообще существуют. Раньше вкладка была однократным ответом.
  const chatHtml = renderToString(
    React.createElement(MemoryRouter, { initialEntries: ["/?tab=chat"] },
      React.createElement(AiOracle))
  );
  for (const cls of ["ochat", "ochat-composer", "ochat-input", "ochat-empty", "ochat-task"]) {
    if (!chatHtml.includes(cls)) throw new Error(`В чате нет класса ${cls}`);
  }
  if (!chatHtml.includes("Оракул")) throw new Error("В чате нет имени агента по умолчанию");
  console.log("SSR OK — вкладка «Вопрос» рендерится как чат");
  process.exit(0);
} catch (e) {
  console.error("SSR FAILED:", e.message);
  console.error(e.stack.split("\n").slice(0, 6).join("\n"));
  process.exit(1);
}
