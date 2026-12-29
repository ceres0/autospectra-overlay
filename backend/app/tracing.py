"""Private OpenTelemetry exporter. Only finite, allowlisted scalars leave the span."""

import json
import os
from pathlib import Path

from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor, SpanExporter, SpanExportResult

KEYS = (
    "stage",
    "tool",
    "steps",
    "elapsed_ms",
    "succeeded",
    "skipped",
    "failed",
    "retries",
    "tokens",
    "calls",
)
STAGES = {
    "consult",
    "selection",
    "planned",
    "observed",
    "replanned",
    "evaluated",
    "verified",
    "proposed",
    "retry",
    "model",
    "running",
    "completed",
    "succeeded",
    "failed",
    "cancelled",
    "review",
    "waiting",
    "queued",
    "tool",
    "decision",
    "recovery",
}
TOOLS = {
    "read",
    "align",
    "detect",
    "integrate",
    "summarize",
    "diagnose_shift",
    "align_correlation",
    "rules",
    "cloud",
    "ollama",
}


class LocalExporter(SpanExporter):
    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)

    def export(self, spans):
        for span in spans:
            fields = {}
            for key in KEYS:
                value = span.attributes.get(key)
                if (
                    (key == "stage" and value in STAGES)
                    or (key == "tool" and value in TOOLS)
                    or (key not in ("stage", "tool") and type(value) in (float, int))
                ):
                    fields[key] = value
            # No task/session identifiers, input/output, span resources, exceptions or filenames.
            record = json.dumps(
                {"time_ns": span.start_time, "trace": format(span.context.trace_id, "032x"), **fields}
            )
            try:
                fd = os.open(
                    self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600
                )
                try:
                    os.write(fd, (record + "\n").encode())
                finally:
                    os.close(fd)
            except OSError:
                return SpanExportResult.FAILURE
        return SpanExportResult.SUCCESS


class LocalTraces:
    def __init__(self, filename: str):
        self.provider = None
        if filename:
            self.provider = TracerProvider(shutdown_on_exit=False)
            self.provider.add_span_processor(SimpleSpanProcessor(LocalExporter(Path(filename))))
            self.tracer = self.provider.get_tracer("autospectra.local")

    def span(self, stage: str, **attrs):
        from contextlib import nullcontext

        if self.provider is None:
            return nullcontext()
        return self.tracer.start_as_current_span(
            "agent",
            attributes={"stage": stage, **attrs},
            record_exception=False,
            set_status_on_exception=False,
        )

    def event(self, event):
        obs = event.get("observation") or {}
        fields = {k: obs[k] for k in ("succeeded", "skipped", "failed") if k in obs}
        if event.get("tool"):
            fields["tool"] = event["tool"]
        with self.span(
            event["kind"], steps=event.get("step", 0), elapsed_ms=event.get("durationMs") or 0, **fields
        ):
            pass

    def close(self):
        if self.provider:
            self.provider.shutdown()
