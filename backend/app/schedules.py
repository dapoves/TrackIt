"""Vercel Schedules entrypoint for automatic read-only broker synchronization.

Two daily runs in Europe/Madrid handle Trading 212's asynchronous CSV export cleanly:
- 06:00 queues CSV exports for every due API connection (stores pending_sync_ref).
- 07:00 collects finished exports and imports them idempotently into the ledger.
"""

from __future__ import annotations

import logging

from vercel.schedules import ScheduleMetadata, schedule

from app.services.scheduled_sync import run_scheduled_sync_job

logger = logging.getLogger(__name__)


@schedule(cron="0 6 * * *", name="morning-kickoff", timezone="Europe/Madrid")
@schedule(cron="0 7 * * *", name="morning-collect", timezone="Europe/Madrid")
async def run_broker_sync(metadata: ScheduleMetadata) -> dict[str, int]:
    stats = await run_scheduled_sync_job()
    logger.info("Schedule %s (%s) finished: %s", metadata.name, metadata.execution_id, stats)
    return stats
