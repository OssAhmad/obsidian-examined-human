package org.examinedhuman.app

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import java.io.File

/**
 * Read-only check of which days are validated, straight from the selected database, so a nudge
 * never nags about a day that was already examined on another device. Reads a private temporary
 * copy and deletes it; never writes to the user's folder. Skips (returns null) whenever a SQLite
 * WAL or journal sidecar has content, because the main file alone may then be out of date.
 */
object DbProbe {
    fun validatedDates(c: Context): List<String>? = runCatching {
        val device = c.getSharedPreferences("device", Context.MODE_PRIVATE)
        val tree = device.getString("tree", null) ?: return null
        val name = device.getString("name", null)?.takeIf { DatabaseFiles.validName(it) } ?: return null
        val folder = LocalFolder(c.contentResolver, Uri.parse(tree))
        val entries = folder.list()
        if (!entries.containsKey(name)) return null
        for (side in listOf("$name-wal", "$name-journal")) entries[side]?.let { if (it.size != 0L) return null }
        val copy = File(c.noBackupFilesDir, "probe-${System.nanoTime()}.db")
        try {
            copy.writeBytes(folder.read(name))
            SQLiteDatabase.openDatabase(copy.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
                val review = db.rawQuery("SELECT 1 FROM sqlite_master WHERE type='table' AND name='eh_daily_review'", null).use { it.moveToFirst() }
                val sql = if (review)
                    "SELECT note_date AS day FROM imported_notes i WHERE NOT EXISTS(SELECT 1 FROM eh_daily_review r WHERE r.date=i.note_date) " +
                        "UNION SELECT date AS day FROM eh_daily_review WHERE validated=1"
                else "SELECT DISTINCT note_date AS day FROM imported_notes"
                db.rawQuery(sql, null).use { cursor -> buildList { while (cursor.moveToNext()) cursor.getString(0)?.let(::add) } }.sorted()
            }
        } finally {
            for (suffix in listOf("", "-journal", "-wal", "-shm")) File(copy.path + suffix).delete()
        }
    }.getOrNull()
}
