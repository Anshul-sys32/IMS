package com.ims.android

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(entities = [SyncQueueEntity::class, TripReportQueueEntity::class], version = 2, exportSchema = false)
abstract class ImsDatabase : RoomDatabase() {
    abstract fun syncQueueDao(): SyncQueueDao
    abstract fun tripReportQueueDao(): TripReportQueueDao

    companion object {
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL(
                    "CREATE TABLE IF NOT EXISTS trip_report_queue (" +
                        "reportId TEXT NOT NULL PRIMARY KEY, " +
                        "tripId TEXT NOT NULL, " +
                        "payloadJson TEXT NOT NULL, " +
                        "status TEXT NOT NULL, " +
                        "createdAt TEXT NOT NULL, " +
                        "retryCount INTEGER NOT NULL DEFAULT 0, " +
                        "lastAttemptAt TEXT, " +
                        "rejectionReason TEXT)"
                )
            }
        }

        @Volatile private var instance: ImsDatabase? = null

        fun get(context: Context): ImsDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context.applicationContext, ImsDatabase::class.java, "ims.db")
                .addMigrations(MIGRATION_1_2)
                .fallbackToDestructiveMigration(false)
                .build().also { instance = it }
        }
    }
}
