import asyncio, json, ssl, time, subprocess, sys
import websockets
COACH="QA_mx6r205z"; URL=f"wss://trainwbrain.ru/api/ws?token={COACH}"
CLIENT="QA_client_fixture"; API="http://127.0.0.1:8000/api"

def curl(method, path, body=None):
    cmd=["curl","-s","-X",method,f"{API}{path}","-H",f"Authorization: Bearer {CLIENT}"]
    if body is not None:
        cmd+=["-H","Content-Type: application/json","-d",json.dumps(body)]
    return subprocess.run(cmd,capture_output=True,text=True).stdout

async def main():
    ssl_ctx=ssl.create_default_context(); ssl_ctx.check_hostname=False; ssl_ctx.verify_mode=ssl.CERT_NONE
    r=curl("POST","/sessions/start",{"plan_id":"qaclient-plan-0001","athlete_telegram_id":999000111222,"week":1,"day":1,"date":"2026-12-03"})
    j=json.loads(r)
    SID=j.get("id") or j.get("detail",{}).get("session_id")
    if not SID:
        print("start failed:",r[:300]); return
    print("session:",SID)
    # open coach WS AND client WS
    got=[]
    async with websockets.connect(URL,ssl=ssl_ctx) as coach:
        print("[coach ws] connected")
        # mark all sets done as the client
        t0=time.time()
        s=json.loads(curl("GET",f"/sessions/{SID}"))
        for ex in s["exercises"]:
            for i in range(len(ex["set_logs"])):
                curl("PATCH",f"/sessions/{SID}/exercise/{ex['order']}/set/{i}",{"done":True})
        print("all sets marked done; elapsed %.1fs"%(time.time()-t0))
        fin=curl("POST",f"/sessions/{SID}/finish")
        st=json.loads(fin).get("status") if fin.strip().startswith("{") else fin[:200]
        print("finish ->",st)
        print("client status now:", json.loads(curl("GET",f"/sessions/{SID}")).get("status"))
        try:
            while time.time()-t0<25:
                raw=await asyncio.wait_for(coach.recv(),timeout=25-(time.time()-t0))
                m=json.loads(raw)
                if m.get("type")=="pong": continue
                got.append(m)
                print(f"  COACH RECEIVED [{time.time()-t0:.1f}s] type={m.get('type')} room={m.get('room')} payload={json.dumps(m.get('payload'),ensure_ascii=False)[:260]}")
        except asyncio.TimeoutError: pass
    print(f"--- coach events total: {len(got)}")
    json.dump(got,open("/opt/trainwbrain/qa/rt_coach_events.json","w"),ensure_ascii=False,indent=1)
asyncio.run(main())
