"""
Миграция: проставить `start_date` активным планам, чтобы работала
автопрокрутка недель (`_effective_plan_week` в server.py).

Зачем: поле `current_week` менялось только вручную и на практике осталось
равным 1 у всех 27 планов, а `start_date` был заполнен у 1 плана из 27.
Поэтому план не «прокручивался»: клиент через два месяца видел ту же первую
неделю. Код уже умеет считать неделю по календарю, но ему нужна точка отсчёта.

Откуда берём дату старта:
  1) если у плана есть сессии — дата ПЕРВОЙ выполненной тренировки
     (это фактическое начало работы по плану);
  2) если сессий нет — дата создания плана (created_at);
  3) если нет и её — плана не трогаем и сообщаем об этом.

Безопасность:
  * по умолчанию --dry-run: только показывает, что будет сделано;
  * --apply выполняет запись;
  * трогаем ТОЛЬКО планы со статусом active без start_date;
  * существующий start_date никогда не перезаписывается;
  * `current_week` не меняется — неделя вычисляется при чтении, поэтому
    миграция обратима (достаточно удалить проставленный start_date).

Запуск:
    cd backend
    ./.venv/bin/python scripts/migrate_plan_start_dates.py           # посмотреть
    ./.venv/bin/python scripts/migrate_plan_start_dates.py --apply   # применить
"""

import asyncio
import os
import sys
from datetime import date
from pathlib import Path

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
load_dotenv(ROOT / ".env.local", override=True)

sys.path.insert(0, str(ROOT))
from server import _app_today, _effective_plan_week  # noqa: E402

APPLY = "--apply" in sys.argv


async def main() -> None:
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client[os.environ.get("DB_NAME", "trainwbrain_db")]

    today = _app_today()
    plans = await db.plans.find(
        {"status": "active", "start_date": None},
        {"_id": 0, "id": 1, "athlete_telegram_id": 1, "name": 1,
         "created_at": 1, "weeks": 1},
    ).to_list(500)

    if not plans:
        print("Нечего мигрировать: у всех активных планов start_date уже задан.")
        return

    print(f"Сегодня: {today.isoformat()}")
    print(f"Режим: {'ПРИМЕНЕНИЕ (--apply)' if APPLY else 'просмотр (dry-run)'}")
    print(f"Активных планов без start_date: {len(plans)}\n")

    updated = skipped = 0
    for plan in plans:
        plan_id = plan["id"]
        athlete = plan.get("athlete_telegram_id")
        weeks = len(plan.get("weeks") or [])

        # 1) Первая сессия по плану — фактический старт работы.
        first_session = await db.workout_sessions.find_one(
            {"plan_id": plan_id, "date": {"$ne": None}},
            {"_id": 0, "date": 1}, sort=[("date", 1)],
        )
        source = None
        start = None
        if first_session and first_session.get("date"):
            start = str(first_session["date"])[:10]
            source = "первая сессия"
        elif plan.get("created_at"):
            start = str(plan["created_at"])[:10]
            source = "created_at"

        if not start:
            print(f"  ПРОПУСК {athlete}: нет ни сессий, ни created_at")
            skipped += 1
            continue

        try:
            date.fromisoformat(start)
        except ValueError:
            print(f"  ПРОПУСК {athlete}: некорректная дата {start!r}")
            skipped += 1
            continue

        week_now = _effective_plan_week({**plan, "start_date": start})
        print(f"  {athlete}: start_date={start} ({source}) "
              f"недель={weeks} -> неделя {week_now}")

        if APPLY:
            # Условие start_date: None защищает от перезаписи, если между
            # чтением и записью поле уже заполнили (идемпотентность).
            res = await db.plans.update_one(
                {"id": plan_id, "start_date": None},
                {"$set": {"start_date": start}},
            )
            updated += res.modified_count
        else:
            updated += 1

    print()
    if APPLY:
        print(f"Обновлено планов: {updated}, пропущено: {skipped}")
    else:
        print(f"Будет обновлено: {updated}, пропущено: {skipped}")
        print("Для применения запустите с флагом --apply")
    client.close()


if __name__ == "__main__":
    asyncio.run(main())
