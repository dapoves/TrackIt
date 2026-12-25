import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.core.security import check_rate_limit
from app.db.session import get_db
from app.models.import_batch import ImportBatch
from app.models.portfolio import BrokerAccount, Portfolio
from app.parsers.base import BrokerType
from app.services.importer import commit_statement, preview_statement

router = APIRouter(prefix="/imports", tags=["imports"])

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
UPLOAD_CHUNK_BYTES = 1024 * 1024  # 1 MB


async def _read_upload_limited(file: UploadFile) -> bytes:
    """Stream upload in 1 MB chunks and abort immediately once MAX_UPLOAD_BYTES is exceeded."""
    buf = bytearray()
    while True:
        chunk = await file.read(UPLOAD_CHUNK_BYTES)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="File exceeds 25 MB limit.",
            )
    return bytes(buf)


@router.post("/preview")
async def preview_import(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    file: Annotated[UploadFile, File(...)],
    broker: Annotated[BrokerType | None, Query()] = None,
) -> dict[str, Any]:
    """Parse an uploaded statement and preview counts, duplicates, and overlaps."""
    check_rate_limit(f"import:{user.id or 'local'}", limit=20, window_sec=60.0)
    content = await _read_upload_limited(file)
    try:
        return await preview_statement(
            db,
            filename=file.filename or "statement.csv",
            content=content,
            broker_override=broker,
            owner_id=user.id,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.post("/commit")
async def commit_import(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    file: Annotated[UploadFile, File(...)],
    broker: Annotated[BrokerType | None, Query()] = None,
    include_banking: Annotated[bool, Query()] = True,
    skip_overlapping_revolut_crypto: Annotated[bool, Query()] = True,
) -> dict[str, Any]:
    """Parse and idempotently import a statement into the Canonical Ledger."""
    check_rate_limit(f"import:{user.id or 'local'}", limit=20, window_sec=60.0)
    content = await _read_upload_limited(file)
    try:
        return await commit_statement(
            db,
            filename=file.filename or "statement.csv",
            content=content,
            broker_override=broker,
            include_banking=include_banking,
            skip_overlapping_revolut_crypto=skip_overlapping_revolut_crypto,
            owner_id=user.id,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.get("")
async def list_imports(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> list[dict[str, Any]]:
    """List past import batches ordered from newest to oldest."""
    stmt = (
        select(ImportBatch)
        .join(BrokerAccount, BrokerAccount.id == ImportBatch.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .order_by(ImportBatch.created_at.desc())
        .limit(100)
    )
    batches = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": str(b.id),
            "broker": b.broker,
            "source_filename": b.source_filename,
            "status": b.status,
            "inserted_count": b.inserted_count,
            "duplicate_count": b.duplicate_count,
            "skipped_count": b.skipped_count,
            "snapshot_count": b.snapshot_count,
            "warnings": b.warnings,
            "created_at": b.created_at.isoformat(),
        }
        for b in batches
    ]


@router.delete("/{batch_id}", status_code=status.HTTP_200_OK)
async def undo_import(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    """Delete an import batch and cascade-delete all transactions and snapshots it created."""
    batch = (
        await db.execute(
            select(ImportBatch)
            .join(BrokerAccount, BrokerAccount.id == ImportBatch.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(ImportBatch.id == batch_id, owner_filter(Portfolio.owner_id, user.id))
        )
    ).scalar_one_or_none()
    if batch is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Import batch not found.")
    await db.delete(batch)
    await db.commit()
    return {"status": "deleted", "batch_id": str(batch_id)}
