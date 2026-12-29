"""Generate the frontend schema offline, without connecting to a database or model."""

import json

from .api import create_app
from .config import Settings

if __name__ == "__main__":
    app = create_app(Settings(url="sqlite:///:memory:"))
    print(json.dumps(app.openapi(), ensure_ascii=False, sort_keys=True))
