/**
 * useBackgroundJobs — персистентный менеджер фоновых ИИ-задач.
 *
 * Хранит задачи в localStorage, опрашивает их статус на сервере и позволяет
 * вернуться к результату после навигации/перезагрузки. Единственный источник
 * записи в "twb_bg_jobs": экраны вызывают addBgJob/updateBgJob/removeBgJob,
 * а нижний кружок читает список через хук.
 *
 * Задача:
 *   { id, kind, preview, local, status: "pending"|"running"|"done"|"error",
 *     progress: string, pct?: number, stale?: boolean, attempts404?: number,
 *     result, error, createdAt: ISO, updatedAt: ISO }
 *
 * updatedAt трактуется как «когда последний раз был успешный контакт с
 * задачей»: хук двигает его на каждом успешном ответе сервера, даже если
 * текст прогресса не изменился. Иначе долгая, но живая генерация с
 * неизменным progress через 10 минут считалась бы потерянной (см. STALE_MS
 * в lib/bgJobTypes.js).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { getAiJob } from "@/api";

const STORAGE_KEY = "twb_bg_jobs";

/** Событие «список задач изменился» для синхронизации в пределах вкладки. */
export const BG_JOBS_EVENT = "twb:bg-jobs";

/** Локальная задача (чат Оракула) не переживает перезагрузку страницы. */
const LOCAL_TTL = 5 * 60 * 1000;

/** Завершённые задачи старше 6 ч считаются истёкшими и вычищаются. */
const EXPIRE_AFTER_MS = 6 * 60 * 60 * 1000;

/** Сколько раз сервер должен ответить 404, чтобы задача стала stale. */
const MAX_404 = 3;

/**
 * «Карантин» для только что созданной задачи.
 *
 * 404 сразу после старта — это нормально: задача могла ещё не доехать до
 * хранилища, а прокси/реплика отдать старый ответ; параллельно фронт мог
 * восстановить задачи из localStorage после перезагрузки, и сервер о них
 * знает не мгновенно. Объявлять такую задачу потерянной в первые секунды
 * значит показывать «нет связи» на работе, которая вот-вот начнёт давать
 * прогресс. Поэтому вердикт stale выносится только после трёх 404 И если
 * задаче больше минуты. Спиннер всё равно не вечный: порог наступает на
 * 4-м 404, то есть примерно через 60 секунд после старта опроса.
 */
const STALE_GRACE_MS = 60 * 1000;

/**
 * Жёсткий предел опроса: если задача не отзывалась 30 минут, прекращаем
 * стучаться. Иначе «потерянная» задача жгла бы батарею бесконечными запросами.
 */
const POLL_GIVE_UP_MS = 30 * 60 * 1000;

/**
 * Как часто перепроверять задачу, помеченную stale.
 *
 * «Потеряна» — это вердикт после трёх 404, но сервер мог перезапуститься и
 * поднять задачу снова (или 404 прилетел из-за прокси). Редкий опрос раз в
 * минуту даёт шанс восстановиться, а не заставляет пользователя запускать
 * работу заново.
 */
const STALE_RETRY_MS = 60 * 1000;

/**
 * Сколько всего перепроверять stale-задачу, прежде чем окончательно сдаться.
 * Дальше — только кнопка «Скрыть»: бесконечно дёргать сервер нельзя.
 */
const STALE_RETRY_TOTAL_MS = 30 * 60 * 1000;

/**
 * Как часто обновлять updatedAt при неизменном ответе сервера.
 *
 * updatedAt — это «когда последний раз была связь» (по нему считается stale),
 * но писать его в localStorage каждые 2 секунды значит переписывать
 * хранилище и будить подписчиков 30 раз в минуту без единого видимого
 * изменения. Отметки раз в 20 секунд для проверки «молчит 10 минут» хватает
 * с большим запасом.
 */
const HEARTBEAT_MS = 20 * 1000;

const FINISHED = new Set(["done", "error", "canceled"]);

/**
 * Поля задачи, которые приходят от сервера. updatedAt/attempts404 в сравнение
 * не входят: они меняются всегда, и если их учитывать, «изменилось» было бы
 * правдой на каждом тике — ровно то, чего мы избегаем.
 */
const SERVER_FIELDS = ["status", "progress", "pct", "result", "error"];

function nowIso() {
  return new Date().toISOString();
}

function timestamp(value) {
  const t = Date.parse(value || "");
  return Number.isFinite(t) ? t : 0;
}

// ---- localStorage helpers ----
function readAll() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((job) => {
      if (!job || !job.id) return false;
      const updated = timestamp(job.updatedAt) || timestamp(job.createdAt);

      // «Expired»: завершённые задачи старше 6 ч больше не нужны — ни в
      // карточке, ни в хранилище (иначе оно растёт бесконечно).
      if (
        FINISHED.has(job.status) &&
        updated &&
        now - updated > EXPIRE_AFTER_MS
      ) {
        return false;
      }

      // Локальная задача: результат приходит в ответ на запрос, которого
      // после перезагрузки уже нет, поэтому «вечно running» локальный job
      // выкидываем из хранилища (страховка от вечного спиннера).
      if (job.local && (job.status === "running" || job.status === "pending")) {
        const started = timestamp(job.createdAt);
        return started > 0 && now - started < LOCAL_TTL;
      }
      return true;
    });
  } catch {
    return [];
  }
}

function writeAll(jobs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
  } catch {
    /* no-op: переполнение/приватный режим — не повод падать */
  }
  // storage-событие в той же вкладке не приходит, поэтому подписчиков
  // (хук в кружке) будим своим событием.
  try {
    window.dispatchEvent(new Event(BG_JOBS_EVENT));
  } catch {
    /* no-op */
  }
}

// ---- Утилиты (публичный API для экранов-инициаторов) ----
export function getBgJobs() {
  return readAll();
}

export function addBgJob({
  id,
  kind,
  preview,
  local = false,
  status = "running",
}) {
  if (!id) return;
  const jobs = readAll();
  // Не дублируем: повторный клик по кнопке не должен плодить строки.
  if (jobs.find((j) => j.id === id)) return;
  jobs.unshift({
    id,
    kind: kind || "",
    preview: preview || "",
    local: !!local,
    status,
    progress: "",
    pct: null,
    result: null,
    error: null,
    // Счётчик 404: три подряд — задача потеряна на сервере (см. pollOne).
    attempts404: 0,
    stale: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  writeAll(jobs);
}

export function updateBgJob(id, updates) {
  const jobs = readAll();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx === -1) return;
  jobs[idx] = { ...jobs[idx], ...updates, updatedAt: nowIso() };
  writeAll(jobs);
}

export function removeBgJob(id) {
  writeAll(readAll().filter((j) => j.id !== id));
}

/**
 * «Скрыть готовые»: убираем только то, что не требует решения пользователя.
 *
 * Зачем не просто «оставить running» (как было раньше): такой фильтр выкидывал
 * задачи в статусе pending и вообще любые не-running записи, из-за чего
 * счётчик и кольцо прыгали, а ошибки («Повторить») исчезали без следа.
 * Активные задачи не трогаем никогда, ошибки — тоже: их нужно разобрать.
 */
export function clearDoneJobs() {
  writeAll(
    readAll().filter((job) => {
      if (job.status === "done" || job.status === "canceled") return false;
      // «Отменено» приходит как error с текстом — это тоже «завершено».
      if (job.status === "error" && job.error === "Отменено") return false;
      return true;
    }),
  );
}

/**
 * React-хук: синхронизирует список из localStorage и фоново опрашивает
 * активные серверные задачи.
 *
 * opts.interval — период опроса (по умолчанию 2 с, как в спеке).
 * Возвращает { jobs, activeCount, runningCount, clearDone, remove, refresh }.
 */
export default function useBackgroundJobs(opts = {}) {
  const [jobs, setJobs] = useState(() => readAll());
  const mountedRef = useRef(true);
  // Снимок сырого хранилища: если он не изменился, setState не нужен.
  const lastRawRef = useRef(null);
  const interval = Math.max(1000, opts.interval || 2000);

  const sync = useCallback(() => {
    if (!mountedRef.current) return;
    // Читаем «сырой» localStorage: сравнение строк дешевле сравнения
    // объектов и позволяет не перерисовывать список, когда ничего не
    // поменялось (опрос идёт каждые 2 секунды, лишние рендеры не нужны).
    let raw = "[]";
    try {
      raw = window.localStorage.getItem(STORAGE_KEY) || "[]";
    } catch {
      /* no-op */
    }
    if (raw === lastRawRef.current) return;
    lastRawRef.current = raw;
    setJobs(readAll());
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Первая загрузка + подписка на изменения (своё событие и межвкладочное).
  useEffect(() => {
    sync();
    window.addEventListener(BG_JOBS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(BG_JOBS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [sync]);

  // Фоновый опрос активных задач. Ровно один цикл setTimeout: каждый тик
  // планирует следующий только после завершения предыдущего, поэтому
  // интервалы не накладываются друг на друга.
  useEffect(() => {
    let stopped = false;
    let timer = null;

    const pollOne = async (job) => {
      try {
        const backend = await getAiJob(job.id);
        if (stopped) return false;
        const patch = {
          // Успешный ответ = связь есть: двигаем updatedAt даже без новых
          // данных, иначе живая задача «стареет» и становится stale.
          updatedAt: nowIso(),
          attempts404: 0,
        };
        // Сервер снова ответил — задача ожила, снимаем пометку «нет связи».
        if (job.stale) {
          patch.stale = false;
          patch.staleAt = null;
        }

        if (
          backend.progress &&
          typeof backend.progress === "string" &&
          backend.progress.length > 3
        ) {
          patch.progress = backend.progress;
        }
        // Процент для полосы/кольца. Бэкенд ограничивает его 95 до done —
        // не перезаписываем это значение «на глаз».
        if (typeof backend.progress_pct === "number") {
          patch.pct = backend.progress_pct;
        }

        // Сервер может вернуть pending, пока задача ждёт воркер: это не
        // ошибка, кружок покажет «В очереди».
        if (backend.status === "pending") {
          patch.status = "pending";
        } else if (backend.status && backend.status !== "running") {
          patch.status = backend.status;
          patch.pct =
            backend.status === "done" ? 100 : (patch.pct ?? job.pct ?? null);
          if (backend.template) patch.result = backend.template;
          if (backend.error) patch.error = backend.error;
        } else {
          // Сервер отдаёт "running" (или статус не указан, но задача ещё не
          // завершена) — значит она выполняется; pending выше уже обработан.
          patch.status = "running";
        }

        // Сравниваем с тем, что уже лежит в хранилище: если сервер не сказал
        // ничего нового, писать нечего — кроме редкого heartbeat, который
        // подтверждает, что задача жива.
        const stored = readAll().find((item) => item.id === job.id);
        const changed =
          !stored ||
          stored.stale === true ||
          SERVER_FIELDS.some(
            (key) => key in patch && stored[key] !== patch[key],
          );
        const heartbeatStale =
          Date.now() - (timestamp(stored && stored.updatedAt) || 0) >
          HEARTBEAT_MS;

        if (changed || heartbeatStale) {
          updateBgJob(job.id, changed ? patch : { updatedAt: nowIso() });
        }
        return true;
      } catch (err) {
        if (stopped) return false;
        const code = err?.response?.status;
        if (code === 404 || code === 403) {
          // 404 — задача исчезла на сервере (перезапуск/очистка), 403 — она
          // принадлежит другому пользователю. Ждать нечего: после трёх 404
          // помечаем stale, чтобы не крутить спиннер вечно.
          const attempts = Math.min(MAX_404, (job.attempts404 || 0) + 1);
          const age = Date.now() - (timestamp(job.createdAt) || Date.now());
          // 403 — задача чужая, ждать бессмысленно в любом возрасте.
          // 404 — только когда задача уже не «младенец» (см. STALE_GRACE_MS).
          const lost =
            code === 403 || (attempts >= MAX_404 && age >= STALE_GRACE_MS);
          if (lost) {
            updateBgJob(job.id, {
              stale: true,
              attempts404: attempts,
              // Отметка нужна, чтобы перепроверки stale-задачи не длились
              // дольше STALE_RETRY_TOTAL_MS.
              staleAt: job.staleAt || nowIso(),
            });
          } else if (attempts !== job.attempts404) {
            updateBgJob(job.id, { attempts404: attempts });
          }
        }
        // Прочие ошибки (офлайн, таймаут) не повод объявлять задачу мёртвой:
        // повторим на следующем тике.
        return false;
      }
    };

    const tick = async () => {
      if (stopped) return;
      // На скрытой вкладке не тратим батарею — на экране ничего не видно.
      if (!document.hidden) {
        const current = readAll();
        const now = Date.now();
        const active = current.filter((job) => {
          if (job.local) return false;
          if (job.status !== "running" && job.status !== "pending")
            return false;
          const updated = timestamp(job.updatedAt);
          if (job.stale === true) {
            // Перепроверяем редко и ограниченно по времени: задача либо
            // воскреснет, либо окончательно уйдёт из кружка.
            const staleSince = timestamp(job.staleAt) || updated;
            return (
              now - updated >= STALE_RETRY_MS &&
              now - staleSince < STALE_RETRY_TOTAL_MS
            );
          }
          // Обычная задача: 30 минут без единого успешного ответа — сдаёмся.
          return now - updated < POLL_GIVE_UP_MS;
        });
        for (const job of active) {
          if (stopped) return;
          await pollOne(job);
        }
        // Даже когда опрашивать было нечего, синхронизируемся с хранилищем:
        // задача могла появиться из другой вкладки.
        sync();
      }
      if (!stopped) timer = window.setTimeout(tick, interval);
    };

    tick();

    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [sync, interval]);

  const activeCount = jobs.filter(
    (job) =>
      !job.local &&
      (job.status === "running" || job.status === "pending") &&
      job.stale !== true,
  ).length;

  return {
    jobs,
    activeCount,
    // Оставлено для обратной совместимости с прежними вызовами
    // (HomeScreen читал runningCount для плашки задач).
    runningCount: activeCount,
    clearDone() {
      clearDoneJobs();
      sync();
    },
    remove(id) {
      removeBgJob(id);
      sync();
    },
    refresh: sync,
  };
}
