"""Listen on the coach's personal WebSocket room while a client finishes a workout.

Verifies what the coach actually receives in realtime and how fast.
"""
import asyncio
import json
import ssl
import sys
import time

import websockets

COACH_TOKEN = "QA_mx6r205z"
URL = f"wss://trainwbrain.ru/api/ws?token={COACH_TOKEN}"
WAIT = float(sys.argv[1]) if len(sys.argv) > 1 else 90.0


async def main():
    t0 = time.time()
    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode = ssl.CERT_NONE
    events = []
    async with websockets.connect(URL, ssl=ssl_ctx, additional_headers={"Host": "trainwbrain.ru"}) as ws:
        print(f"[ws] connected in {(time.time()-t0)*1000:.0f} ms")
        await ws.send(json.dumps({"type": "ping"}))
        try:
            while time.time() - t0 < WAIT:
                raw = await asyncio.wait_for(ws.recv(), timeout=max(0.5, WAIT - (time.time() - t0)))
                ms = (time.time() - t0) * 1000
                try:
                    m = json.loads(raw)
                except Exception:
                    m = {"type": "?", "raw": raw[:200]}
                t = m.get("type")
                if t == "pong":
                    continue
                events.append({"ms": ms, "type": t, "room": m.get("room"), "payload": m.get("payload")})
                print(f"[{ms:.0f}ms] {t} room={m.get('room')} payload={json.dumps(m.get('payload'), ensure_ascii=False)[:400]}")
        except asyncio.TimeoutError:
            pass
    print(f"--- total events: {len(events)}")
    with open("/opt/trainwbrain/qa/ws_coach_events.json", "w", encoding="utf-8") as f:
        json.dump(events, f, ensure_ascii=False, indent=1)


asyncio.run(main())
