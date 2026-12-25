import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.ai import router as ai_router
from app.api.analytics import router as analytics_router
from app.api.auth import router as auth_router
from app.api.connections import router as connections_router
from app.api.health import router as health_router
from app.api.imports import router as imports_router
from app.api.invites import router as invites_router
from app.api.mcp import router as mcp_router
from app.api.portfolios import router as portfolios_router
from app.api.preferences import router as preferences_router
from app.api.savings import router as savings_router
from app.core.config import get_settings

settings = get_settings()

# Fail-closed startup checks in production / Vercel
if settings.app_env.lower() in ("production", "prod") or os.getenv("VERCEL"):
    if not settings.auth_required:
        raise RuntimeError("AUTH_REQUIRED must be true in production.")
    if not settings.secret_key or settings.secret_key.startswith("change-me"):
        raise RuntimeError("SECRET_KEY must be set to a secure value in production.")
    if not settings.byok_encryption_key or settings.byok_encryption_key.startswith("change-me"):
        raise RuntimeError("BYOK_ENCRYPTION_KEY must be set to a valid Fernet key in production.")

app = FastAPI(
    title="TrackIt API",
    version="0.3.0",
    description=(
        "Unified multi-broker portfolio tracker API with canonical ledger, "
        "analytics, BYOK AI copilot, remote MCP server, and beta invites."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router, prefix="/api/v1")
app.include_router(auth_router, prefix="/api/v1")
app.include_router(imports_router, prefix="/api/v1")
app.include_router(connections_router, prefix="/api/v1")
app.include_router(portfolios_router, prefix="/api/v1")
app.include_router(analytics_router, prefix="/api/v1")
app.include_router(savings_router, prefix="/api/v1")
app.include_router(preferences_router, prefix="/api/v1")
app.include_router(ai_router, prefix="/api/v1")
app.include_router(mcp_router, prefix="/api/v1")
app.include_router(invites_router, prefix="/api/v1")
