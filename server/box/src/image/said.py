"""The agent's container says once, in one line, that it is ready or what failed: to the porch, whose network it shares and which
passes the line on to the server's socket (porch.py). It has no socket of the server's itself. `said.py ok` or `said.py <what failed>`."""
import socket
import sys

READY_PORT = 63275

if __name__ == "__main__":
    try:
        with socket.create_connection(("127.0.0.1", READY_PORT), 5) as s:
            s.sendall((" ".join(sys.argv[1:])[:200] + "\n").encode("ascii", "replace"))
    except OSError:
        sys.exit(1)
