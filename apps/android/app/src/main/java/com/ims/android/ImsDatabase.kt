package com.ims.android

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(entities = [SyncQueueEntity::class], version = 1, exportSchema = false)
abstract class ImsDatabase : RoomDatabase() {
    abstract fun syncQueueDao(): SyncQueueDao

    companion object {
        @Volatile private var instance: ImsDatabase? = null

        fun get(context: Context): ImsDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context.applicationContext, ImsDatabase::class.java, "ims.db")
                .fallbackToDestructiveMigration(false)
                .build().also { instance = it }
        }
    }
}
