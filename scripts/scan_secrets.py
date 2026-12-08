#!/usr/bin/env python3
"""Поиск секретов в файлах, которые попадут в git-коммит.

Зачем: перед публикацией в публичный репозиторий нужно убедиться, что туда
не уедут токены, пароли и ключи. Секрет, однажды отправленный в GitHub,
остаётся в истории и кэшах навсегда — простого `git rm` недостаточно.

Запуск:
    python3 scripts/scan_secrets.py            # только показать
    python3 scripts/scan_secrets.py --staged   # только файлы из индекса

Выход: 1, если найдено что-то критичное.
"""

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Файлы/каталоги, которые не надо сканировать
SKIP_DIRS = {"node_modules", ".venv", "venv", "build", "dist", ".git",
             "__pycache__", ".pytest_cache", "coverage", ".next"}
SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff",
            ".woff2", ".ttf", ".eot", ".mp4", ".pdf", ".zip", ".pptx",
            ".pyc", ".so", ".map"}

# (имя, регулярка, «критично ли»)
PATTERNS = [
    ("Telegram bot token", re.compile(r"\b\d{8,12}:[A-Za-z0-9_-]{30,}\b"), True),
    ("MongoDB URI с паролем",
     re.compile(r"mongodb(?:\+srv)?://[^/\s:@]+:[^/\s@]+@"), True),
    ("OpenAI-подобный ключ", re.compile(r"\bsk-[A-Za-z0-9]{20,}\b"), True),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b"), True),
    ("Приватный ключ", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"), True),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b"), True),
    ("JWT-подобный секрет",
     re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"), False),
    ("Пароль в коде",
     re.compile(r"""(?:password|passwd|pwd)\s*[:=]\s*['"][^'"\s]{8,}['"]""",
                re.IGNORECASE), False),
    ("Секрет в коде",
     re.compile(r"""(?:secret|api_key|apikey|token)\s*[:=]\s*['"][^'"\s]{16,}['"]""",
                re.IGNORECASE), False),
]

# Значения, которые не являются настоящими секретами
ALLOW = [
    re.compile(r"your[_-]?token", re.I), re.compile(r"<.*>"), re.compile(r"\$\{"),
    re.compile(r"xxx+", re.I), re.compile(r"change[_-]?me", re.I),
    re.compile(r"example", re.I), re.compile(r"placeholder", re.I),
    re.compile(r"test[_-]?token", re.I), re.compile(r"^\s*$"),
    re.compile(r"process\.env"), re.compile(r"os\.getenv"),
]


def git_files(staged: bool) -> list:
    """Файлы, которые уйдут в коммит (изменённые + новые)."""
    if staged:
        out = subprocess.run(["git", "diff", "--cached", "--name-only"],
                             cwd=ROOT, capture_output=True, text=True).stdout
    else:
        tracked = subprocess.run(["git", "diff", "--name-only"],
                                 cwd=ROOT, capture_output=True, text=True).stdout
        untracked = subprocess.run(
            ["git", "ls-files", "--others", "--exclude-standard"],
            cwd=ROOT, capture_output=True, text=True).stdout
        out = tracked + "\n" + untracked
    files = []
    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        p = ROOT / line
        if not p.is_file():
            continue
        if any(part in SKIP_DIRS for part in p.parts):
            continue
        if p.suffix.lower() in SKIP_EXT:
            continue
        files.append(p)
    return sorted(set(files))


def allowed(value: str) -> bool:
    return any(a.search(value) for a in ALLOW)


def main() -> int:
    staged = "--staged" in sys.argv
    files = git_files(staged)
    print(f"Проверяю файлов: {len(files)} (режим: "
          f"{'индекс' if staged else 'рабочее дерево'})\n")

    critical = warnings = 0
    for path in files:
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for lineno, line in enumerate(text.splitlines(), 1):
            if len(line) > 4000:      # минифицированные бандлы
                continue
            for name, rx, is_critical in PATTERNS:
                for m in rx.finditer(line):
                    val = m.group(0)
                    if allowed(val):
                        continue
                    rel = path.relative_to(ROOT)
                    masked = val[:12] + "…" + val[-4:] if len(val) > 20 else val[:8] + "…"
                    tag = "КРИТИЧНО" if is_critical else "проверить"
                    print(f"[{tag}] {rel}:{lineno}  {name}: {masked}")
                    if is_critical:
                        critical += 1
                    else:
                        warnings += 1

    print()
    if critical:
        print(f"⛔ Критичных находок: {critical}. Пуш ОТМЕНЁН.")
        return 1
    if warnings:
        print(f"⚠️  Предупреждений: {warnings} — просмотрите вручную.")
    else:
        print("✅ Секретов не найдено.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
