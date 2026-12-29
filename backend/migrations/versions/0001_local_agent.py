"""Adopt a compatible methods table, never drop user-created methods."""

import sqlalchemy as sa
from alembic import op

revision = "0001_local_agent"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("methods"):
        op.create_table(
            "methods",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("parameters", sa.Text(), nullable=False, unique=True),
            sa.Column("createdAt", sa.BigInteger(), nullable=False),
            sqlite_autoincrement=True,
        )
    elif not {"id", "parameters", "createdAt"}.issubset(
        c["name"] for c in inspector.get_columns("methods")
    ):
        raise RuntimeError("Existing methods schema is not compatible.")
    op.create_table(
        "agent_sessions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
    )
    op.create_table(
        "agent_tasks",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("session_id", sa.String(64), sa.ForeignKey("agent_sessions.id"), nullable=False),
        sa.Column("request_id", sa.String(64), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.BigInteger(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("lease", sa.String(64)),
        sa.Column("expires", sa.BigInteger(), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("output", sa.JSON(), nullable=False),
        sa.Column("decisions", sa.JSON(), nullable=False),
        sa.Column("pending", sa.JSON()),
        sa.Column("message", sa.Text(), nullable=False),
        sa.UniqueConstraint("session_id", "request_id"),
    )
    op.create_index("ix_agent_tasks_session_id", "agent_tasks", ["session_id"])
    op.create_index("ix_agent_tasks_status", "agent_tasks", ["status"])
    op.create_table(
        "agent_events",
        sa.Column(
            "task_id", sa.String(64), sa.ForeignKey("agent_tasks.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("seq", sa.Integer(), primary_key=True),
        sa.Column("event_key", sa.String(120), nullable=False),
        sa.Column("body", sa.JSON(), nullable=False),
        sa.UniqueConstraint("task_id", "event_key"),
    )


def downgrade():
    # Refuse an accidental destructive downgrade with live tasks.
    if op.get_bind().execute(sa.text("SELECT 1 FROM agent_tasks LIMIT 1")).first():
        raise RuntimeError("Remove or back up agent tasks before downgrading.")
    op.drop_table("agent_events")
    op.drop_table("agent_tasks")
    op.drop_table("agent_sessions")
