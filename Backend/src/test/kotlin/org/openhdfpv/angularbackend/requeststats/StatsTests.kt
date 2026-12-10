package org.openhdfpv.angularbackend.requeststats

import nl.basjes.parse.useragent.UserAgentAnalyzer
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

class StatsTests {
    private val day = LocalDate.of(2026, 12, 1)
    private val pi = UUID.randomUUID()
    private val gone = UUID.randomUUID()
    private fun hit(d: Long, image: UUID, visitor: String?, country: String? = "DE") =
        Hit(day.plusDays(d).atTime(12, 0), image, country, "ImageWriter", visitor)

    @Test
    fun `summarizes downloads`() {
        val hits = listOf(hit(0, pi, "a"), hit(0, pi, "a"), hit(0, pi, "b", "US"), hit(2, pi, "a"), hit(2, gone, "a", null), hit(2, pi, null), hit(2, pi, null))
        val s = StatsService.summarize(day, day.plusDays(2), hits, hits.take(1), mapOf(pi to ImageInfo("Pi", "1.0", "Raspberry Pi")), 5, 0)
        assertEquals(7, s.downloads)
        assertEquals(6, s.people)
        assertEquals(listOf(3, 0, 4), s.perDay.map { it.count })
        assertEquals(listOf(Count("Pi", 6), Count("", 1)), s.images)
        assertEquals(listOf(Count("DE", 5), Count("", 1), Count("US", 1)), s.countries)
        assertEquals(Count("1.0", 6), s.versions.first())
    }

    @Test
    fun `recognizes programs and visitors`() {
        val v = Visitors("", UserAgentAnalyzer.newBuilder().hideMatcherLoadStats().withField("AgentName").build())
        assertEquals("ImageWriter", v.program("Mozilla/5.0 rpi-imager/1.8"))
        assertEquals("Command line", v.program("curl/8.0"))
        assertEquals(Visitors.BOT, v.program("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"))
        assertEquals("Firefox", v.program("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"))
        assertEquals("Unknown", v.program(null))
        assertEquals(v.id("1.2.3.4", "x"), v.id("1.2.3.4", "x"))
        assertNotEquals(v.id("1.2.3.4", "x"), v.id("1.2.3.5", "x"))
        assertNull(v.country("1.2.3.4"))
    }
}
