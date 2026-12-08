/* Снимок раздела «ИИ-Оракул» без запуска приложения.
 *
 * Зачем: визуальную часть чата нельзя проверить юнит-тестами, а поднимать
 * бэкенд и браузер ради «как выглядит карточка» — дорого. Скрипт рендерит
 * компоненты через react-dom/server с реальным ответом Оракула (сохранённым
 * в /tmp/mock_answer.json) и пишет два самодостаточных HTML-файла:
 *
 *   /tmp/chat_preview.html     — пустое состояние чата (390x844);
 *   /tmp/dialogue_preview.html — диалог с карточкой ответа.
 *
 * Дальше их можно открыть в браузере или снять скриншот:
 *   chromium --headless --window-size=390,1700 \
 *            --screenshot=/tmp/answer.png file:///tmp/dialogue_preview.html
 *
 * Запуск: node scripts/preview-oracle-chat.js
 */
const path = require("path");
const fs = require("fs");
const Module = require("module");
const babel = require("@babel/core");

const SRC = path.resolve(__dirname, "..", "src");
const STUB = path.join(SRC, "__asset_stub__.js");

// "@/x" -> src/x ; css/картинки -> заглушки
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (/\.(css|svg|png|jpe?g|webp|gif)$/.test(request)) return STUB;
  if (request.startsWith("@/")) {
    return origResolve.call(this, path.join(SRC, request.slice(2)), parent, ...rest);
  }
  return origResolve.call(this, request, parent, ...rest);
};
fs.writeFileSync(STUB, "module.exports = {};");
require.extensions[".css"] = () => {};
process.on("exit", () => { try { fs.unlinkSync(STUB); } catch { /* no-op */ } });

const origJs = require.extensions[".js"];
require.extensions[".js"] = function (module, filename) {
  if (filename.includes("node_modules") || filename === STUB) return origJs(module, filename);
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
const OracleChat = require(path.join(SRC, "components/oracle/OracleChat.js")).default;
const OracleAnswer = require(path.join(SRC, "components/oracle/OracleAnswer.js")).default;

const MOCK = "/tmp/mock_answer.json";
if (!fs.existsSync(MOCK)) {
  console.error(`Нет ${MOCK}. Положите туда ответ /api/oracle/chat (JSON).`);
  process.exit(1);
}
const answer = JSON.parse(fs.readFileSync(MOCK, "utf8"));

// Стили в том же порядке, что и в приложении: страница -> токены -> компоненты.
// WorkoutView.css обязателен: карточки раскладки используют его .ex-* классы.
const css = [
  "components/WorkoutView.css",
  "pages/AiOracle.css",
  "components/oracle/tokens.css",
  "components/oracle/OracleChat.css",
  "components/oracle/OracleAnswer.css",
].map((f) => fs.readFileSync(path.join(SRC, f), "utf8")).join("\n");

const BASE_CSS = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root { --twb-nav-space: 96px; }
  body { margin: 0; background: #1C1C1C; font-family: -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff; }
`;

// --- экран 1: пустое состояние (как при первом входе в чат) ---
const emptyHtml = renderToString(React.createElement(OracleChat, {
  athleteId: null, canEditPlan: true, agentsData: null,
}));

const pageChat = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<style>${BASE_CSS}
  .wrap { width: 390px; height: 844px; display: flex; flex-direction: column; overflow: hidden; padding: 0 18px; }
  ${css}
</style></head><body><div class="wrap">${emptyHtml}</div></body></html>`;

// --- экран 2: диалог с карточкой ответа ---
const dialogueHtml = renderToString(
  React.createElement("div", { className: "ochat" },
    React.createElement("div", { className: "ochat-row user" },
      React.createElement("div", { className: "ochat-bubble user" },
        React.createElement("span", { className: "ochat-bubble-text" },
          answer.question || "Стоит ли идти на рекорд в жиме лёжа?"),
        React.createElement("span", { className: "ochat-bubble-time" }, "12:31"))),
    React.createElement("div", { className: "ochat-row bot" },
      React.createElement(OracleAnswer, {
        answer, answerId: answer.answer_id, appliedKinds: [], applying: null,
        canEditPlan: true, onApply: () => {}, onFollowUp: () => {},
      }))));

const pageDialogue = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<style>${BASE_CSS}
  .wrap { width: 390px; min-height: 844px; padding: 0 18px; overflow: hidden; }
  ${css}
</style></head><body><div class="wrap">${dialogueHtml}</div></body></html>`;

fs.writeFileSync("/tmp/chat_preview.html", pageChat);
fs.writeFileSync("/tmp/dialogue_preview.html", pageDialogue);
console.log("/tmp/chat_preview.html — пустое состояние");
console.log("/tmp/dialogue_preview.html — карточка ответа");
