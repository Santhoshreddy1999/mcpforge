from . import ai, connect, core

routers = [core.router, connect.router, ai.router]

__all__ = ["routers"]
