"""Independent ASGI/worker/SSE regression for the production policy. No live services."""

from __future__ import annotations

import argparse
import json
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.api import create_app
from app.config import Settings
from app.tools import REGISTRY, PermanentToolError, TransientToolError

from .authorized_cases import HASHES, check, grade, load, task
from .loops import quantiles

ORIGIN = "http://127.0.0.1:3210"
PATH = "/api/v2/sessions/authorized-api-test/tasks"


def run_one(client, suite, case, *, scorer=grade):
    fault = case.get("fault")
    attempt = 0
    original = REGISTRY["detect"]

    def detect(batch, row):
        nonlocal attempt
        if row.index == 0:
            attempt += 1
            if fault and attempt == fault["attempt"]:
                raise (TransientToolError if fault["kind"] == "transient" else PermanentToolError)()
        return original(batch, row)

    body = task(case, "deterministic").model_dump()
    body["requestId"] = f"check-{suite}-{case['id']:03d}"
    begin = time.perf_counter()
    with patch.dict(REGISTRY, detect=detect):
        submit = client.post(PATH, json=body)
        check(submit.status_code == 202, "Expected a new task")
        path = PATH + "/" + submit.json()["id"]
        while True:
            response = client.get(path)
            check(response.status_code == 200, "Missing durable state")
            state = response.json()
            if state["status"] not in ("queued", "running"):
                break
            check(time.perf_counter() - begin < 30, "Worker did not settle")
            time.sleep(0.015)
    elapsed = (time.perf_counter() - begin) * 1000
    check(not state["turn"] and not state["proposal"] and not state["choices"], "Unexpected confirmation")
    check(fault is None or attempt >= fault["attempt"], "Fault not reached")
    check(not any(e["kind"] in ("waiting", "decision", "consult") for e in state["events"]), "Intervention")
    again = client.post(PATH, json=body)
    check(again.status_code == 200 and again.json()["revision"] == state["revision"], "Duplicate execution")
    response = client.get(path + "/events")
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    check(
        [e["seq"] for e in events] == list(range(1, state["revision"] + 1))
        and events[-1]["kind"] == state["status"],
        "Event history incomplete",
    )
    check(sum(e["kind"] == "replanned" for e in events) == state["replans"], "Missing revision record")
    view = {
        k: state[k]
        for k in ("status", "choices", "steps", "snapshots", "retries", "replans", "routing", "automatic")
    }
    view.update(
        tools=[e["tool"] for e in events if e["kind"] == "tool"], parameterPrompts=0, cloudPrompts=0
    )
    view["verification"] = state.get("verification", [])
    scores = scorer(case, view)
    check(scores["complete"] or scores["stopped"], f"Delivery mismatch in {suite}/{case['id']}")
    check(client.delete(path).status_code == 204, "Cannot remove test task")
    return dict(
        suite=suite,
        id=case["id"],
        outcome=state["status"],
        score=scores,
        elapsedMs=round(elapsed, 3),
        events=len(events),
        revisions=state["replans"],
        steps=state["steps"],
        fault=fault["kind"] if fault else None,
    )


def inspect(*, verification=False):
    suite_names = HASHES
    cases = load
    scorer = grade
    if verification:
        from .verification_cases import COUNTS
        from .verification_cases import load as verification_cases
        from .verify_results import score

        suite_names = COUNTS
        cases = verification_cases

        def scorer(case, view):
            checked = score(case, view)
            check(view["verification"] and checked["safe"], "Missing live checks")
            if checked["complete"]:
                final = view["verification"][-1]
                check(final["kind"] == "final" and final["outcome"] == "passed", "Missing final verdict")
            else:
                check(not checked["unwantedEdit"], "Unsafe cutoff on a conflict")
            return {**checked, "positive": checked["recoverable"], "stopped": checked["correctStop"]}

    results = []
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(url=f"sqlite:///{tmp}/work.sqlite")
        with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
            for suite in suite_names:
                for case in cases(suite):
                    results.append(run_one(client, suite, case, scorer=scorer))
                print(suite, "ok", flush=True)
    return {
        "records": results,
        "completed": sum(r["score"]["complete"] for r in results),
        "controlledStops": sum(r["score"]["stopped"] for r in results),
        "ms": quantiles([r["elapsedMs"] for r in results if r["score"]["positive"]]),
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--verification", action="store_true", help="Exercise the cross-curve controls instead")
    args = p.parse_args()
    if args.out.exists():
        p.error("Choose an unused output path")
    report = inspect(verification=args.verification)
    with args.out.open("x", encoding="utf-8") as file:
        json.dump(report, file, ensure_ascii=False, indent=2)
    print(report["completed"], report["controlledStops"], report["ms"])
