import argparse
import os
from pathlib import Path

import uvicorn

from . import __version__
from .api import create_app


def main():
    parser = argparse.ArgumentParser(description="Mamad Flow local workflow editor")
    parser.add_argument("--version", action="version", version=__version__)
    parser.add_argument(
        "--data", type=Path, default=Path(os.environ.get("MAMAD_FLOW_DATA", "data"))
    )
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument(
        "--plugin", action="append", default=[], help="Load a trusted installed Python entry point"
    )
    parser.add_argument(
        "--container",
        action="store_true",
        help="Bind inside Docker. Publish only to host loopback.",
    )
    args = parser.parse_args()
    print(f"Mamad Flow {__version__} | http://127.0.0.1:{args.port}", flush=True)
    uvicorn.run(
        create_app(args.data, plugins=args.plugin),
        host="0.0.0.0" if args.container else "127.0.0.1",
        port=args.port,
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
