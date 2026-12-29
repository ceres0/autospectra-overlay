import copy
import json
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest
from sqlalchemy import select
from test_api import cfg, serve

from app.database import Task
from app.flow import thread_config
from app.schemas import CreateTask

SID = "test-session-42"
PATH = f"/api/v2/sessions/{SID}/tasks"
BODY = {
    "confirmLocal": True,
    "requestId": "trial-request-01",
    "analysis": {
        "curves": [{"data": [[0, 0], [1, 2], [2, 6], [3, 2], [4, 0]], "xOffset": 0, "locked": False}],
        "viewport": [1, 3],
        "plan": {
            "skill": "report",
            "align": False,
            "scope": "viewport",
            "minProminencePct": 5,
            "minDistance": 0,
        },
    },
}


def wait(client, path, end):
    for _ in range(250):
        value = client.get(path)
        assert value.status_code == 200, value.text
        task = value.json()
        if task["status"] == end:
            return task
        if task["status"] in ("failed", "succeeded", "review", "cancelled"):
            pytest.fail(str((task["status"], task["message"])))
        time.sleep(0.03)
    pytest.fail("Task did not reach target status")


def test_restart_confirmation_sse_and_purge(tmp_path):
    settings = replace(cfg(tmp_path), trace_path=str(tmp_path / "telemetry.jsonl"))
    with serve(settings, tasks=True) as client:
        r = client.post(PATH, json=BODY)
        assert r.status_code == 202, r.text
        url = PATH + "/" + r.json()["id"]
        t = wait(client, url, "waiting")
        assert t["snapshots"][0]["measurement"]["rows"][0]["totalArea"] == 4
        assert t["proposal"]["kind"] == "expand_scope"
        assert client.get(url.replace(SID, "other-test-session")).status_code == 404
        assert client.delete(url).status_code == 409
        assert client.post(PATH, json=BODY).json()["id"] == t["id"]
        other = copy.deepcopy(BODY)
        other["analysis"]["viewport"] = [0, 4]
        assert client.post(PATH, json=other).status_code == 409
        assert (
            client.post(
                url + "/decisions", json={"decisionId": "stale-decision", "action": "approve"}
            ).status_code
            == 409
        )
        cursor = t["revision"]
    with serve(settings, tasks=True) as client:
        assert client.get(url).json()["status"] == "waiting"
        decision = {"decisionId": t["proposal"]["id"], "action": "approve"}
        assert client.post(url + "/decisions", json=decision).status_code == 200
        assert client.post(url + "/decisions", json=decision).status_code == 200
        assert client.post(url + "/decisions", json={**decision, "action": "keep"}).status_code == 409
        done = wait(client, url, "succeeded")
        assert done["replans"] == 1
        assert [s["measurement"]["rows"][0]["totalArea"] for s in done["snapshots"]] == [4, 10]
        assert done["snapshots"][-1]["differences"][0]["areaDelta"] == 6
        assert client.get(PATH).json()["tasks"][0]["status"] == "succeeded"
        stream = client.get(url + "/events?after=1", headers={"Last-Event-ID": str(cursor)})
        assert stream.headers["content-type"].startswith("text/event-stream")
        events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith("data: ")]
        assert [e["seq"] for e in events] == list(range(cursor + 1, done["revision"] + 1))
        assert events[-1]["kind"] == "succeeded"
        assert not any("data" in e for e in events)
        service = client.app.state.jobs
        with service.tx() as db:
            assert "curves" not in db.scalar(select(Task)).payload
        assert client.delete(url).status_code == 204
        assert client.get(url).status_code == 404
        assert not service.graph.get_state(thread_config(done["id"])).values
    logs = (tmp_path / "telemetry.jsonl").read_text()
    assert "observed" in logs
    for value in [
        SID,
        t["id"],
        BODY["requestId"],
        "curves",
        "totalArea",
        "instruction",
        "Bearer",
        "viewport",
    ]:
        assert value not in logs


def test_typed_submission_no_unapproved_fields(tmp_path):
    with serve(cfg(tmp_path), tasks=True) as client:
        for change in [
            {"confirmLocal": False},
            {"confirmLocal": 1},
            {"fault": "terminate"},
            {"version": "v1"},
            {"file": "private.csv"},
        ]:
            r = client.post(PATH, json={**BODY, **change})
            assert r.status_code == 400 and "private" not in r.text
        bad = copy.deepcopy(BODY)
        bad["analysis"]["curves"][0]["name"] = "private"
        assert client.post(PATH, json=bad).status_code == 400
        assert not client.get(PATH).json()["tasks"]


def test_cancel_before_dispatch_and_duplicate_claim(tmp_path):
    with serve(cfg(tmp_path), tasks=True) as client:
        service = client.app.state.jobs
        jobs = []
        service.dispatch = jobs.append
        response = client.post(PATH, json=BODY)
        identity = response.json()["id"]
        url = PATH + "/" + identity
        assert jobs == [identity]
        assert client.post(url + "/cancel", json={}).json()["status"] == "cancelled"
        assert not service.run(identity)
        assert client.post(url + "/recover", json={}).status_code == 409
        other = CreateTask.model_validate({**BODY, "requestId": "other-request-02"})
        task, _ = service.create(SID, other)
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(service.run, [task.id, task.id])) == [False, True]
        assert service.view(SID, task.id).status == "waiting"
        service.cancel(SID, task.id)
        assert service.view(SID, task.id).status == "cancelled"


def test_worker_interruption_reuses_checkpoint_not_completed_tools(tmp_path, monkeypatch):
    with serve(cfg(tmp_path), tasks=True) as client:
        service = client.app.state.jobs
        service.dispatch = lambda _: None
        t, _ = service.create(SID, CreateTask.model_validate(BODY))
        original = service.graph.invoke

        def crash(*args, **kwargs):
            original(*args, **kwargs)
            raise RuntimeError("simulated failure after graph checkpoint")

        monkeypatch.setattr(service.graph, "invoke", crash)
        assert not service.run(t.id)
        assert service.view(SID, t.id).canRecover
        monkeypatch.setattr(service.graph, "invoke", original)
        service.recover(SID, t.id)
        assert service.run(t.id)
        view = service.view(SID, t.id)
        assert view.status == "waiting"
        assert [e.tool for e in view.events if e.kind == "tool"] == [
            "read",
            "detect",
            "integrate",
            "summarize",
        ]
        assert "simulated" not in view.model_dump_json()
