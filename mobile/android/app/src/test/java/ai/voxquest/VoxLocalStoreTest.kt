package ai.voxquest

import ai.voxquest.data.PillGeometry
import ai.voxquest.data.VoxBackupCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VoxLocalStoreTest {

    @Test
    fun snapPillX_snapsToNearestHorizontalEdge() {
        val screenW = 1080
        val pillW = 240
        val margin = 24

        assertEquals(24, PillGeometry.snapX(currentX = 120, pillWidth = pillW, screenWidth = screenW, marginPx = margin))
        assertEquals(1080 - 240 - 24, PillGeometry.snapX(currentX = 700, pillWidth = pillW, screenWidth = screenW, marginPx = margin))
    }

    @Test
    fun clampPillY_keepsPillInsideSafeBounds() {
        val screenH = 2400
        val pillH = 120

        assertEquals(100, PillGeometry.clampY(currentY = -50, pillHeight = pillH, screenHeight = screenH, minTopPx = 100, minBottomPx = 120))
        assertEquals(2400 - 120 - 120, PillGeometry.clampY(currentY = 2350, pillHeight = pillH, screenHeight = screenH, minTopPx = 100, minBottomPx = 120))
        assertEquals(800, PillGeometry.clampY(currentY = 800, pillHeight = pillH, screenHeight = screenH, minTopPx = 100, minBottomPx = 120))
    }

    @Test
    fun backupCodec_roundTripsUserNameAndTranscripts() {
        val entries = listOf(
            VoxBackupCodec.TranscriptEntry(id = "1", text = "Hello VoxQuest", source = "keyboard", timestampMs = 1700000000000L),
            VoxBackupCodec.TranscriptEntry(id = "2", text = "Offline dictation works", source = "pill", timestampMs = 1700000005000L)
        )

        val json = VoxBackupCodec.encodeBackup(userName = "Pavan", entries = entries, exportedAtMs = 1700000010000L)
        val decoded = VoxBackupCodec.decodeBackup(json)

        assertEquals("Pavan", decoded.userName)
        assertEquals(2, decoded.entries.size)
        assertEquals("Hello VoxQuest", decoded.entries[0].text)
        assertEquals("pill", decoded.entries[1].source)
        assertTrue(decoded.exportedAtMs == 1700000010000L)
    }
}
