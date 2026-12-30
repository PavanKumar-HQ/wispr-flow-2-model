package ai.voxquest.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

object PillGeometry {
    fun snapX(currentX: Int, pillWidth: Int, screenWidth: Int, marginPx: Int): Int {
        val maxX = (screenWidth - pillWidth - marginPx).coerceAtLeast(marginPx)
        val center = currentX + pillWidth / 2
        return if (center < screenWidth / 2) marginPx else maxX
    }

    fun clampY(currentY: Int, pillHeight: Int, screenHeight: Int, minTopPx: Int, minBottomPx: Int): Int {
        val maxY = (screenHeight - pillHeight - minBottomPx).coerceAtLeast(minTopPx)
        return currentY.coerceIn(minTopPx, maxY)
    }
}

object VoxBackupCodec {
    data class TranscriptEntry(
        val id: String,
        val text: String,
        val source: String,
        val timestampMs: Long
    )

    data class BackupPayload(
        val userName: String,
        val exportedAtMs: Long,
        val entries: List<TranscriptEntry>
    )

    fun encodeBackup(userName: String, entries: List<TranscriptEntry>, exportedAtMs: Long): String {
        val root = JSONObject()
        root.put("version", 1)
        root.put("userName", userName)
        root.put("exportedAtMs", exportedAtMs)
        val arr = JSONArray()
        for (entry in entries) {
            val obj = JSONObject()
            obj.put("id", entry.id)
            obj.put("text", entry.text)
            obj.put("source", entry.source)
            obj.put("timestampMs", entry.timestampMs)
            arr.put(obj)
        }
        root.put("entries", arr)
        return root.toString(2)
    }

    fun decodeBackup(json: String): BackupPayload {
        val root = JSONObject(json)
        val userName = root.optString("userName", "")
        val exportedAtMs = root.optLong("exportedAtMs", 0L)
        val arr = root.optJSONArray("entries") ?: JSONArray()
        val entries = mutableListOf<TranscriptEntry>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val text = obj.optString("text", "")
            if (text.isNotBlank()) {
                entries.add(
                    TranscriptEntry(
                        id = obj.optString("id", UUID.randomUUID().toString()),
                        text = text,
                        source = obj.optString("source", "app"),
                        timestampMs = obj.optLong("timestampMs", 0L)
                    )
                )
            }
        }
        return BackupPayload(userName = userName, exportedAtMs = exportedAtMs, entries = entries)
    }
}

class VoxLocalStore(context: Context) {

    companion object {
        private const val PREFS_NAME = "voxquest_local_store"
        private const val KEY_USER_NAME = "user_name"
        private const val KEY_TRANSCRIPTS = "transcripts_json"
        private const val KEY_LAST_BACKUP_MS = "last_backup_ms"
        private const val KEY_PILL_X = "pill_x"
        private const val KEY_PILL_Y = "pill_y"
        private const val MAX_ENTRIES = 100
    }

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getUserName(): String = prefs.getString(KEY_USER_NAME, "")?.trim().orEmpty()

    fun setUserName(name: String) {
        prefs.edit().putString(KEY_USER_NAME, name.trim()).apply()
        writeAutoBackup()
    }

    fun hasCompletedOnboarding(): Boolean = getUserName().isNotBlank()

    fun saveTranscript(text: String, source: String): List<VoxBackupCodec.TranscriptEntry> {
        val clean = text.trim()
        if (clean.isEmpty()) return getTranscripts()

        val updated = mutableListOf(
            VoxBackupCodec.TranscriptEntry(
                id = UUID.randomUUID().toString(),
                text = clean,
                source = source,
                timestampMs = System.currentTimeMillis()
            )
        )
        updated.addAll(getTranscripts())
        val capped = updated.take(MAX_ENTRIES)

        val arr = JSONArray()
        for (entry in capped) {
            arr.put(
                JSONObject().apply {
                    put("id", entry.id)
                    put("text", entry.text)
                    put("source", entry.source)
                    put("timestampMs", entry.timestampMs)
                }
            )
        }
        prefs.edit().putString(KEY_TRANSCRIPTS, arr.toString()).apply()
        writeAutoBackup()
        return capped
    }

    fun getTranscripts(): List<VoxBackupCodec.TranscriptEntry> {
        val raw = prefs.getString(KEY_TRANSCRIPTS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val list = mutableListOf<VoxBackupCodec.TranscriptEntry>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val text = obj.optString("text", "")
                if (text.isNotBlank()) {
                    list.add(
                        VoxBackupCodec.TranscriptEntry(
                            id = obj.optString("id", UUID.randomUUID().toString()),
                            text = text,
                            source = obj.optString("source", "app"),
                            timestampMs = obj.optLong("timestampMs", 0L)
                        )
                    )
                }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun clearTranscripts() {
        prefs.edit().remove(KEY_TRANSCRIPTS).apply()
        writeAutoBackup()
    }

    fun exportBackupJson(): String {
        return VoxBackupCodec.encodeBackup(
            userName = getUserName(),
            entries = getTranscripts(),
            exportedAtMs = System.currentTimeMillis()
        )
    }

    fun writeAutoBackup(): File? {
        return try {
            val dir = File(appContext.filesDir, "backups").apply { mkdirs() }
            val file = File(dir, "voxquest_backup.json")
            val now = System.currentTimeMillis()
            file.writeText(
                VoxBackupCodec.encodeBackup(
                    userName = getUserName(),
                    entries = getTranscripts(),
                    exportedAtMs = now
                )
            )
            prefs.edit().putLong(KEY_LAST_BACKUP_MS, now).apply()
            file
        } catch (_: Exception) {
            null
        }
    }

    fun getLastBackupMs(): Long = prefs.getLong(KEY_LAST_BACKUP_MS, 0L)

    fun savePillPosition(x: Int, y: Int) {
        prefs.edit()
            .putInt(KEY_PILL_X, x)
            .putInt(KEY_PILL_Y, y)
            .apply()
    }

    fun getPillPosition(defaultX: Int, defaultY: Int): Pair<Int, Int> {
        val x = prefs.getInt(KEY_PILL_X, defaultX)
        val y = prefs.getInt(KEY_PILL_Y, defaultY)
        return x to y
    }
}
