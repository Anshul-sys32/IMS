package com.ims.android

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import java.time.Instant

class SyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val repository = ApiRepository(applicationContext)
        val db = ImsDatabase.get(applicationContext)
        val entries = db.syncQueueDao().pendingEntries()
        val reports = db.tripReportQueueDao().pendingEntries()
        if (entries.isEmpty() && reports.isEmpty()) return Result.success()

        var failed = false
        for (report in reports) {
            val now = Instant.now().toString()
            try {
                repository.syncTripReport(report.tripId, report.payloadJson)
                db.tripReportQueueDao().update(report.copy(status = "ACCEPTED", lastAttemptAt = now, retryCount = report.retryCount + 1, rejectionReason = null))
            } catch (error: ApiHttpException) {
                val retryable = error.statusCode >= 500 || error.statusCode == 408 || error.statusCode == 429
                db.tripReportQueueDao().update(report.copy(
                    status = if (retryable) "PENDING" else "REJECTED",
                    lastAttemptAt = now,
                    retryCount = report.retryCount + 1,
                    rejectionReason = error.message
                ))
                if (retryable) failed = true
            } catch (error: Exception) {
                failed = true
                db.tripReportQueueDao().update(report.copy(status = "PENDING", lastAttemptAt = now, retryCount = report.retryCount + 1, rejectionReason = error.message))
            }
        }
        for (entry in entries) {
            val sync = repository.sync(entry.payloadJson)
            val now = Instant.now().toString()
            if (sync.isSuccess) {
                val result = sync.getOrNull()?.firstOrNull()
                val state = result?.optString("state")
                if (state == "ACCEPTED") {
                    db.syncQueueDao().update(entry.copy(status = "ACCEPTED", serverSequence = result.optLong("serverSequence").takeIf { it > 0 }, lastAttemptAt = now, retryCount = entry.retryCount + 1))
                } else {
                    val code = result?.optString("code")
                    db.syncQueueDao().update(entry.copy(status = if (code == "INSUFFICIENT_STOCK") "REJECTED" else "REJECTED_RETRYABLE", rejectionCode = code, rejectionReason = result?.optString("reason"), lastAttemptAt = now, retryCount = entry.retryCount + 1))
                }
            } else {
                failed = true
                db.syncQueueDao().update(entry.copy(status = "PENDING", lastAttemptAt = now, retryCount = entry.retryCount + 1))
            }
        }
        // Retry while any entry could not be delivered, even if others were.
        return if (failed) Result.retry() else Result.success()
    }
}
