package ai.voxquest.ui

import java.util.Calendar

enum class HolidaySeason {
    CHRISTMAS,
    NEW_YEAR,
    NONE
}

/**
 * Automatic calendar window matching Desktop ChristmasEffect.tsx:
 * - Dec 20–31: CHRISTMAS (Santa hat & snowfall)
 * - Jan 1–3: NEW_YEAR (teal/gold party hat & confetti)
 * - Jan 4–Dec 19: NONE
 */
fun getActiveHolidaySeason(monthOneBased: Int, dayOfMonth: Int): HolidaySeason {
    if (monthOneBased == 12 && dayOfMonth >= 20) return HolidaySeason.CHRISTMAS
    if (monthOneBased == 1 && dayOfMonth in 1..3) return HolidaySeason.NEW_YEAR
    return HolidaySeason.NONE
}

fun getActiveHolidaySeason(calendar: Calendar = Calendar.getInstance()): HolidaySeason {
    val month = calendar.get(Calendar.MONTH) + 1
    val day = calendar.get(Calendar.DAY_OF_MONTH)
    return getActiveHolidaySeason(month, day)
}
