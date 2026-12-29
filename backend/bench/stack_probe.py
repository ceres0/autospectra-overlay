"""Smoke test the isolated Compose stack. Never point this test at a production workspace."""

import argparse
import json
from pathlib import Path
from time import monotonic, sleep
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

BASE = {"skill": "report", "align": False, "scope": "full", "minProminencePct": 50, "minDistance": 0}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--phase", choices=["enqueue", "waiting", "complete", "all"], default="all")
    p.add_argument("--state", type=Path, required=True)
    args = p.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    client = build_opener(ProxyHandler({}))

    def call(path, body=None, delete=False):
        req = Request(
            origin + path,
            json.dumps(body).encode() if body is not None else None,
            method="DELETE" if delete else "POST" if body is not None else "GET",
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        with client.open(req, timeout=20) as r:
            if r.status == 204:
                return None
            if path.endswith("/events"):
                return [
                    json.loads(line[6:])
                    for line in r.read().decode().splitlines()
                    if line.startswith("data: ")
                ]
            return json.load(r)

    def wait(url, target):
        deadline = monotonic() + 55
        while monotonic() < deadline:
            r = call(url)
            if r["status"] == target:
                return r
            sleep(0.2)
        raise TimeoutError(f"Task did not reach {target}")

    assert call("/healthz")["tasks"]
    # The client runs outside the containers. Submit only the frozen synthetic signal;
    # keep the expected outcomes on this side of the service boundary.
    case = json.loads((Path(__file__).parent / "fixtures" / "authorized_audit.json").read_text())[12]
    assert case["id"] == 13 and not case["fault"] and case["recovery"]["maxChanges"] == 3
    automatic = {k: case[k] for k in ("analysis", "recovery", "grant")}
    automatic.update(
        requestId="scoped-stack-13", confirmLocal=True, policy="deterministic", cadence="hybrid"
    )
    if args.phase in {"all", "enqueue"}:
        plan = call("/api/v1/plan", {"mode": "smart", "instruction": "全程积分并汇总，最小突出度 50%"})
        assert plan["plan"] == BASE
        sid = uuid4().hex
        body = {
            "confirmLocal": True,
            "requestId": uuid4().hex,
            "analysis": {
                "plan": BASE,
                "viewport": [0, 3],
                "curves": [{"data": [[0, 0], [1, 8], [2, 6], [3, 10]], "xOffset": 0, "locked": False}],
            },
        }
        path = "/api/v2/sessions/" + sid + "/tasks"
        job = call(path, body)
        assert call(path, body)["id"] == job["id"]
        assert job["status"] in {"queued", "running", "waiting"}
        url = path + "/" + job["id"]
        scoped = call(path, automatic)
        direct = path + "/" + scoped["id"]
        assert call(path, automatic)["id"] == scoped["id"]
        with args.state.open("x") as f:
            json.dump({"url": url, "direct": direct}, f)
        print("submitted once", job["status"])
    else:
        previous = json.loads(args.state.read_text())
        url = previous["url"]
        direct = previous["direct"]
    if args.phase in {"waiting", "all", "complete"}:
        job = wait(url, "waiting")
        assert (
            job["proposal"]["kind"] == "lower_threshold"
            and job["proposal"]["plan"]["minProminencePct"] == 10
        )
        assert job["snapshots"][0]["measurement"]["rows"][0]["totalArea"] == 0
        print("checkpoint and proposal verified")
        auto = wait(direct, "succeeded")
        assert auto["grant"] == case["grant"] and auto["replans"] == 3
        assert (
            len(auto["snapshots"]) == 4
            and not auto["turn"]
            and not auto["proposal"]
            and not auto["choices"]
        )
        assert sorted(s["kind"] for s in auto["automatic"]) == case["oracle"]["required"]
        assert [s["totalArea"] for s in auto["snapshots"][-1]["measurement"]["rows"]] == [
            s["totalArea"] for s in case["oracle"]["rows"]
        ]
        trace = call(direct + "/events")
        assert not any(e["kind"] in ("waiting", "decision", "consult") for e in trace)
        assert sum(e["kind"] == "replanned" for e in trace) == 3
        assert call(direct.rsplit("/", 1)[0], automatic)["revision"] == auto["revision"]
        print("three scoped revisions and four measurements without intervention verified")
        if args.phase == "waiting":
            args.state.write_text(
                json.dumps(
                    {
                        "url": url,
                        "direct": direct,
                        "directRevision": auto["revision"],
                        "proposal": job["proposal"]["id"],
                    }
                )
            )
        if args.phase == "complete":
            assert previous["proposal"] == job["proposal"]["id"]
            assert previous["directRevision"] == auto["revision"]
    if args.phase in {"all", "complete"}:
        response = {"decisionId": job["proposal"]["id"], "action": "approve"}
        call(url + "/decisions", response)
        call(url + "/decisions", response)
        done = wait(url, "succeeded")
        assert done["replans"] == 1
        assert [x["measurement"]["rows"][0]["totalArea"] for x in done["snapshots"]] == [0, 5]
        assert done["snapshots"][1]["reusedTools"] == ["read"]
        entries = call(url + "/events")
        assert [e["seq"] for e in entries] == list(range(1, done["revision"] + 1))
        assert len([e for e in entries if e["kind"] == "replanned"]) == 1
        call(url, delete=True)
        call(direct, delete=True)
        assert not call(url.rsplit("/", 1)[0])["tasks"]
        print("approved once, restored areas [0, 5], events and deletion verified")


if __name__ == "__main__":
    main()
