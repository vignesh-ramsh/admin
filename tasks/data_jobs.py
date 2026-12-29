"""An import or export whose background job has ended without saying so on its own record."""

import logging

import arc

logger = logging.getLogger("admin.jobs")

STOPPED = "It stopped before it was finished. Retry it, or start it again."


@arc.relay.task(queue="default", cron="*/5 * * * *")
async def mark_stopped_data_jobs() -> None:
    """The record of an import or export says "Queued" or "Running" until the job itself changes that. A job that was
    given up (its process died again and again) or ran past the time limit never does, and the record could neither be
    retried nor deleted. The job and the record are queued in one transaction, so one without the other has stopped."""
    rows = await arc.relay.sql(
        "UPDATE \"_data_import_export_job\" AS j SET status = 'Failed', error = $1, finished_at = now() "
        "WHERE j.status IN ('Queued', 'Running') AND NOT EXISTS (SELECT 1 FROM \"_job_log\" AS l "
        "WHERE l.status IN ('Queued', 'Running') AND l.payload -> 'args' @> jsonb_build_array(j.id::text)) RETURNING j.id",
        STOPPED,
    )
    for row in rows:
        logger.error(f"import/export {row['id']} marked failed: its background job is gone")
