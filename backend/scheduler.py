"""
Планировщик задач для автоматических уведомлений.

Использует APScheduler для периодического выполнения проверок.
"""

import logging
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from motor.motor_asyncio import AsyncIOMotorDatabase

from notifications import (
    notify_upcoming_workouts,
    notify_daily_reports,
    check_and_notify_skipped_workouts
)

logger = logging.getLogger(__name__)

scheduler = AsyncIOScheduler()

# Через сколько часов забытая тренировка считается «зависшей».
STALE_SESSION_HOURS = 18


def _parse_ts(value):
    """Приводит метку времени из Mongo к aware-datetime.

    В коллекции `workout_sessions` поля времени лежат вперемешку: часть —
    строки ISO (`2026-11-30T07:38:39.440921+00:00`), часть — BSON Date
    (`status_updated_at`). Поэтому сравнивать их в запросе нельзя: парсим
    в Python и сравниваем уже datetime.
    """
    from datetime import datetime, timezone

    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        txt = value.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(txt)
        except ValueError:
            return None
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return None


async def close_stale_sessions(db: AsyncIOMotorDatabase,
                               max_age_hours: float = STALE_SESSION_HOURS,
                               dry_run: bool = False):
    """Закрывает «зависшие» тренировки в статусе in_progress.

    Забытая тренировка не истекает никогда и создаёт две проблемы:
    клиент навсегда отображается у тренера как «тренируется сейчас»
    (`GET /coach/{tg}/clients` считает `is_training_now` просто по статусу),
    а старт новой блокируется ответом 409 в `/sessions/start`.

    Сессия закрывается, только если последняя активность по ней старше
    `max_age_hours`. Данные (упражнения/подходы) не удаляются. Признак
    `auto_closed` отличает такое закрытие от настоящего завершения; в
    статистику оно не попадёт, если ни одно упражнение не доведено до
    `status == "done"` (см. `_finished_sessions` в server.py).
    """
    from datetime import datetime, timezone, timedelta

    if max_age_hours <= 0:
        return 0

    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=max_age_hours)

    stale = []
    cursor = db.workout_sessions.find({"status": "in_progress"})
    async for s in cursor:
        last = None
        for key in ("last_event_at", "updated_at", "started_at", "created_at"):
            ts = _parse_ts(s.get(key))
            if ts and (last is None or ts > last):
                last = ts
        if last is None or last < cutoff:
            stale.append(s)

    if not stale:
        logger.info("close_stale_sessions: no stale sessions")
        return 0

    if dry_run:
        logger.info(f"close_stale_sessions (dry-run): would close {len(stale)} session(s)")
        return len(stale)

    closed = 0
    for s in stale:
        # Условие по status защищает от гонки: если спортсмен завершил
        # тренировку между выборкой и апдейтом, мы её не перезапишем.
        res = await db.workout_sessions.update_one(
            {"id": s["id"], "status": "in_progress"},
            {"$set": {
                "status": "finished",
                "finished_at": now.isoformat(),
                "auto_closed": True,
                "closed_reason": f"stale_in_progress_gt_{max_age_hours}h",
                "live_status": "idle",
                "paused": False,
                "updated_at": now.isoformat(),
                "status_updated_at": now,
            }},
        )
        closed += res.modified_count
        if res.modified_count:
            logger.info(
                f"close_stale_sessions: closed session {s.get('id')} "
                f"(athlete {s.get('athlete_telegram_id')}, date {s.get('date')})"
            )

    logger.info(f"close_stale_sessions: closed {closed} stale session(s) older than {max_age_hours}h")
    return closed


def init_scheduler(db: AsyncIOMotorDatabase):
    """
    Инициализация планировщика задач.
    
    Args:
        db: База данных MongoDB
    """
    
    # Задача 1: Проверка предстоящих тренировок (каждые 15 минут)
    scheduler.add_job(
        func=notify_upcoming_workouts,
        trigger=IntervalTrigger(minutes=15),
        args=[db],
        id="notify_upcoming_workouts",
        name="Напоминания о предстоящих тренировках",
        replace_existing=True,
        max_instances=1
    )
    logger.info("Scheduled: notify_upcoming_workouts (every 15 minutes)")
    
    # Задача 2: Напоминания о заполнении отчетов (каждый день в 20:00)
    scheduler.add_job(
        func=notify_daily_reports,
        trigger=CronTrigger(hour=20, minute=0, timezone="UTC"),
        args=[db],
        id="notify_daily_reports",
        name="Напоминания о заполнении отчетов",
        replace_existing=True,
        max_instances=1
    )
    logger.info("Scheduled: notify_daily_reports (daily at 20:00 UTC)")
    
    # Задача 3: Проверка пропущенных тренировок (каждый день в 23:00)
    scheduler.add_job(
        func=check_and_notify_skipped_workouts,
        trigger=CronTrigger(hour=23, minute=0, timezone="UTC"),
        args=[db],
        id="check_skipped_workouts",
        name="Проверка пропущенных тренировок",
        replace_existing=True,
        max_instances=1
    )
    logger.info("Scheduled: check_skipped_workouts (daily at 23:00 UTC)")
    
    # Задача 4: Очистка старых логов уведомлений (каждую неделю)
    scheduler.add_job(
        func=cleanup_notification_logs,
        trigger=CronTrigger(day_of_week="mon", hour=3, minute=0, timezone="UTC"),
        args=[db],
        id="cleanup_notification_logs",
        name="Очистка старых логов уведомлений",
        replace_existing=True,
        max_instances=1
    )
    logger.info("Scheduled: cleanup_notification_logs (weekly on Monday at 03:00 UTC)")

    # Задача 5: Закрытие «зависших» тренировок (каждый час)
    # Без неё забытая сессия in_progress блокирует старт новых навсегда (409)
    # и держит клиента в статусе «тренируется сейчас».
    scheduler.add_job(
        func=close_stale_sessions,
        trigger=IntervalTrigger(hours=1),
        args=[db],
        id="close_stale_sessions",
        name="Закрытие зависших тренировок",
        replace_existing=True,
        max_instances=1
    )
    logger.info(f"Scheduled: close_stale_sessions (hourly, >{STALE_SESSION_HOURS}h)")

    logger.info("Scheduler initialized with 5 jobs")


def start_scheduler():
    """Запуск планировщика."""
    if not scheduler.running:
        scheduler.start()
        logger.info("Scheduler started")
    else:
        logger.warning("Scheduler is already running")


def stop_scheduler():
    """Остановка планировщика."""
    if scheduler.running:
        scheduler.shutdown(wait=True)
        logger.info("Scheduler stopped")
    else:
        logger.warning("Scheduler is not running")


async def cleanup_notification_logs(db: AsyncIOMotorDatabase):
    """
    Удаление старых логов уведомлений (старше 30 дней).
    
    Сохраняет историю только за последний месяц для экономии места.
    """
    from datetime import datetime, timezone, timedelta
    
    cutoff_date = datetime.now(timezone.utc) - timedelta(days=30)
    
    result = await db.notification_log.delete_many({
        "sent_at": {"$lt": cutoff_date}
    })
    
    deleted_count = result.deleted_count
    logger.info(f"Cleaned up {deleted_count} old notification logs")
    
    return deleted_count


def get_scheduler_status():
    """
    Получить статус планировщика и список задач.
    
    Returns:
        Dict с информацией о планировщике
    """
    jobs_info = []
    
    for job in scheduler.get_jobs():
        next_run_time = getattr(job, "next_run_time", None)
        next_run = next_run_time.isoformat() if next_run_time else None
        
        jobs_info.append({
            "id": job.id,
            "name": job.name,
            "next_run": next_run,
            "trigger": str(job.trigger)
        })
    
    return {
        "running": scheduler.running,
        "jobs_count": len(jobs_info),
        "jobs": jobs_info
    }
