"""Wire contracts. Inputs intentionally have no name, filename or free-form metadata field."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, validate_assignment=True)


Skill = Literal["inspect", "detect", "integrate", "report"]
Scope = Literal["full", "viewport"]
Mode = Literal["smart", "rules", "ollama", "auto", "cloud"]
Tool = Literal["read", "align", "detect", "integrate", "summarize", "diagnose_shift", "align_correlation"]
Strategy = Literal["maximum", "correlation"]
Status = Literal["queued", "running", "waiting", "succeeded", "review", "failed", "cancelled"]
Issue = Literal[
    "invalid_curve",
    "invalid_reference",
    "low_alignment",
    "empty_signal",
    "weak_peaks",
    "short_viewport",
    "truncated",
    "insufficient_samples",
    "numeric_error",
    "ambiguous_shift",
]
Decision = Literal["lower_threshold", "expand_scope", "use_correlation"]
Reply = Literal["approve", "keep"]
Pair = Annotated[list[float], Field(min_length=2, max_length=2)]
Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{12,64}$")]


class Plan(Strict):
    skill: Skill
    align: bool
    scope: Scope
    minProminencePct: float = Field(ge=0, le=100)
    minDistance: float = Field(ge=0)


class Usage(Strict):
    input: int = Field(ge=0)
    output: int = Field(ge=0)
