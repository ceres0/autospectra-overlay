"""Use a separate saver connection. Raw curve arrays only exist in the local job payload."""

import sqlite3
from contextlib import ExitStack

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.checkpoint.sqlite import SqliteSaver


def open_saver(stack: ExitStack, url: str, *, setup=True):
    if url.startswith("postgresql://"):
        pg = stack.enter_context(PostgresSaver.from_conn_string(url))
        if setup:
            pg.setup()
        return pg
    conn = sqlite3.connect(url, check_same_thread=False, timeout=15)
    stack.callback(conn.close)
    saver = SqliteSaver(conn)
    saver.setup()
    return saver
