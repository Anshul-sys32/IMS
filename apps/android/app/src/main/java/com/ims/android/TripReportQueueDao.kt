package com.ims.android

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface TripReportQueueDao {
    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(entry: TripReportQueueEntity)

    @Update
    suspend fun update(entry: TripReportQueueEntity)

    @Query("SELECT * FROM trip_report_queue ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<TripReportQueueEntity>>

    @Query("SELECT * FROM trip_report_queue WHERE status = 'PENDING' ORDER BY createdAt ASC")
    suspend fun pendingEntries(): List<TripReportQueueEntity>
}
