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
        if (entries.isEmpty()) return Result.success()

        var failed = false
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
