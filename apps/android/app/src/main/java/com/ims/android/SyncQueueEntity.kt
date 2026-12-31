package com.ims.android

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "sync_queue")
data class SyncQueueEntity(
    @PrimaryKey val clientTxId: String,
    val payloadJson: String,
    val payloadHash: String,
    val status: String,
    val clientTimestamp: String,
    val serverSequence: Long? = null,
    val rejectionCode: String? = null,
    val rejectionReason: String? = null,
    val retryCount: Int = 0,
    val lastAttemptAt: String? = null
)
