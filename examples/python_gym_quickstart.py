#!/usr/bin/env python3
"""Zero-dependency Python quickstart for KuBiTionAdvanture Headless Gym HTTP API (`npm run agent-gym`)."""
import json, os, urllib.request

BASE = os.environ.get("KUBITION_GYM_URL", "http://127.0.0.1:4191")

def api(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{BASE}{path}", data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))

if __name__ == "__main__":
    # 1. Reset an isolated session on built-in scenario s1_first_week
    r0 = api("POST", "/env/reset", {"scenarioId": "s1_first_week"})
    sid = r0["sessionId"]
    print(f"[reset] session={sid} seed={r0['seed']} day={r0['observation']['time']['day']}")

    # 2. Take a step (query unlocked places, then travel or sleep) & capture deterministic snapshot
    s1 = api("POST", "/env/step", {"sessionId": sid, "tool": "camp_facility", "args": {"action": "sleep", "hours": 2}})
    snap = api("GET", f"/env/snapshot?sessionId={sid}")["snapshot"]
    print(f"[step 1] hour={s1['observation']['time']['hour']} score={s1['stepMetrics']['progressionScore']}")

    # 3. Clone snapshot into a counterfactual branch session (for MCTS / Reflexion tree search)
    branch = api("POST", "/env/restore", {"snapshot": snap})
    print(f"[restore] cloned_branch={branch['sessionId']} hour={branch['observation']['time']['hour']}")
    api("DELETE", f"/env/session?sessionId={sid}")
    api("DELETE", f"/env/session?sessionId={branch['sessionId']}")
