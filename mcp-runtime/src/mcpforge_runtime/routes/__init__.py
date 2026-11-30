from .inspector import router as inspector_router
from .servers import router as servers_router

routers = [servers_router, inspector_router]
