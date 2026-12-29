import os

import uvicorn

from .api import create_app
from .config import Settings


def main():
    # Keep host-only service and checkpoints private. Containers expose only a loopback-published port.
    os.umask(0o077)
    cfg = Settings.from_env()
    bind = "0.0.0.0" if os.environ.get("ASO_IN_CONTAINER") == "1" else "127.0.0.1"
    uvicorn.run(create_app(cfg), host=bind, port=cfg.port, proxy_headers=False, access_log=False)


if __name__ == "__main__":
    main()
