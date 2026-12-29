from alembic import context

from app.config import Settings
from app.database import Base, make_engine


def migrate(connection):
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    raise RuntimeError("Use an online database for legacy schema discovery.")
if (provided := context.config.attributes.get("connection")) is not None:
    migrate(provided)
else:
    engine = make_engine(Settings.from_env().url)
    try:
        with engine.connect() as conn:
            migrate(conn)
    finally:
        engine.dispose()
