package ai.voxquest.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class HolidaySeasonTest {

    @Test
    fun returnsChristmasForDec20Through31() {
        assertEquals(HolidaySeason.CHRISTMAS, getActiveHolidaySeason(12, 20))
        assertEquals(HolidaySeason.CHRISTMAS, getActiveHolidaySeason(12, 25))
        assertEquals(HolidaySeason.CHRISTMAS, getActiveHolidaySeason(12, 31))
    }

    @Test
    fun returnsNewYearForJan1Through3() {
        assertEquals(HolidaySeason.NEW_YEAR, getActiveHolidaySeason(1, 1))
        assertEquals(HolidaySeason.NEW_YEAR, getActiveHolidaySeason(1, 2))
        assertEquals(HolidaySeason.NEW_YEAR, getActiveHolidaySeason(1, 3))
    }

    @Test
    fun returnsNoneOutsideHolidayWindows() {
        assertEquals(HolidaySeason.NONE, getActiveHolidaySeason(1, 4))
        assertEquals(HolidaySeason.NONE, getActiveHolidaySeason(6, 15))
        assertEquals(HolidaySeason.NONE, getActiveHolidaySeason(12, 19))
    }
}
