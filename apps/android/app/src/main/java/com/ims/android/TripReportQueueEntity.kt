package com.ims.android

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "trip_report_queue")
data class TripReportQueueEntity(
    @PrimaryKey val reportId: String,
    val tripId: String,
    val payloadJson: String,
    val status: String,
    val createdAt: String,
    val retryCount: Int = 0,
    val lastAttemptAt: String? = null,
    val rejectionReason: String? = null
)
