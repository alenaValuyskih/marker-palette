"""Local server for development: python tools/serve.py [port]. Serves the project folder on 127.0.0.1.
Unlike `python -m http.server` it has a long connection queue, so several browsers can load the app at once."""
import http.server
import pathlib
import sys
from functools import partial


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


root = pathlib.Path(__file__).resolve().parent.parent
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
Server(("127.0.0.1", port), partial(http.server.SimpleHTTPRequestHandler, directory=str(root))).serve_forever()
