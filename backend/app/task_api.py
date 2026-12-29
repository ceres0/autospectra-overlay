import asyncio
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from .decisions import Authorize
from .schemas import CreateTask, Key, Respond, TaskList, TaskView

router = APIRouter(prefix="/api/v2/sessions/{session_id}/tasks", tags=["agent"])


@router.post("", response_model=TaskView)
def create(session_id: Key, body: CreateTask, request: Request, response: Response):
    task, created = request.app.state.jobs.create(session_id, body)
    response.status_code = 202 if created else 200
    return task


@router.get("", response_model=TaskList)
def history(session_id: Key, request: Request):
    return TaskList(tasks=request.app.state.jobs.list(session_id))


@router.get("/{identity}", response_model=TaskView)
def view(session_id: Key, identity: Key, request: Request):
    return request.app.state.jobs.view(session_id, identity)


@router.post("/{identity}/decisions", response_model=TaskView)
def respond(session_id: Key, identity: Key, body: Respond, request: Request):
    return request.app.state.jobs.respond(session_id, identity, body)


@router.post("/{identity}/consult", response_model=TaskView)
def consult(session_id: Key, identity: Key, body: Authorize, request: Request):
    return request.app.state.jobs.consult(session_id, identity, body)


@router.post("/{identity}/cancel", response_model=TaskView)
def cancel(session_id: Key, identity: Key, request: Request):
    return request.app.state.jobs.cancel(session_id, identity)


@router.post("/{identity}/recover", response_model=TaskView)
def recover(session_id: Key, identity: Key, request: Request):
    return request.app.state.jobs.recover(session_id, identity)


@router.delete("/{identity}", status_code=204)
def erase(session_id: Key, identity: Key, request: Request):
    request.app.state.jobs.erase(session_id, identity)
    return Response(status_code=204)


@router.get(
    "/{identity}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}},
)
async def stream(
    session_id: Key,
    identity: Key,
    request: Request,
    after: Annotated[int, Query(ge=0)] = 0,
    last_event_id: Annotated[int | None, Header(ge=0)] = None,
):
    jobs = request.app.state.jobs
    cursor = max(after, last_event_id or 0)
    first = await run_in_threadpool(jobs.stream, session_id, identity, cursor)

    async def iterate():
        seq = cursor
        entries, status = first
        quiet = 0
        while True:
            for e in entries:
                yield f"id: {e.seq}\ndata: {e.model_dump_json(exclude_none=True)}\n\n"
                seq = e.seq
                quiet = 0
            if status not in {"running", "queued"}:
                break
            if await request.is_disconnected():
                break
            if quiet >= 60:
                yield ": keepalive\n\n"
                quiet = 0
            await asyncio.sleep(0.18)
            quiet += 1
            entries, status = await run_in_threadpool(jobs.stream, session_id, identity, seq)

    return StreamingResponse(iterate(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
