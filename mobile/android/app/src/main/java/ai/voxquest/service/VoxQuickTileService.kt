package ai.voxquest.service

import android.content.Intent
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.core.content.ContextCompat

class VoxQuickTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = if (FloatingPillService.isRunning) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        val intent = Intent(this, FloatingPillService::class.java)
        if (FloatingPillService.isRunning) {
            stopService(intent)
            qsTile?.state = Tile.STATE_INACTIVE
        } else {
            ContextCompat.startForegroundService(this, intent)
            qsTile?.state = Tile.STATE_ACTIVE
        }
        qsTile?.updateTile()
    }
}
