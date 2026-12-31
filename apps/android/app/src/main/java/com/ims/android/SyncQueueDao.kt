package com.ims.android

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface SyncQueueDao {
    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(entry: SyncQueueEntity)

    @Update
    suspend fun update(entry: SyncQueueEntity)

    @Query("SELECT * FROM sync_queue ORDER BY clientTimestamp ASC")
    fun observeAll(): Flow<List<SyncQueueEntity>>

    @Query("SELECT * FROM sync_queue WHERE status = 'PENDING' OR status = 'REJECTED_RETRYABLE' ORDER BY clientTimestamp ASC")
    suspend fun pendingEntries(): List<SyncQueueEntity>

    @Query("SELECT * FROM sync_queue WHERE clientTxId = :clientTxId")
    suspend fun find(clientTxId: String): SyncQueueEntity?

    @Query("DELETE FROM sync_queue WHERE clientTxId = :clientTxId")
    suspend fun delete(clientTxId: String)

    @Query("UPDATE sync_queue SET status = 'PENDING', rejectionCode = NULL, rejectionReason = NULL WHERE clientTxId = :clientTxId")
    suspend fun retryRejected(clientTxId: String)
}
