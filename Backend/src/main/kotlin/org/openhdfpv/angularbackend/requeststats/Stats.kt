package org.openhdfpv.angularbackend.requeststats

import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.UUID

/** One download or one fetched image list */
data class Hit(val time: LocalDateTime, val imageId: UUID?, val country: String?, val program: String?, val visitor: String?)
data class Count(val name: String, val count: Int)
data class DayCount(val day: LocalDate, val count: Int)
data class ImageInfo(val name: String, val version: String?, val device: String?)
data class Stats(
    val from: LocalDate, val to: LocalDate,
    val downloads: Int, val before: Int,
    /** The same person loading the same image twice a day counts once */
    val people: Int,
    /** Image lists fetched: how often the ImageWriter was used */
    val lists: Int, val listsBefore: Int,
    val perDay: List<DayCount>, val images: List<Count>, val versions: List<Count>, val devices: List<Count>,
    val countries: List<Count>, val programs: List<Count>
)

@Service
class StatsService(
    private val requests: RequestRepository,
    private val images: BuildImagesRepository,
    private val releases: ReleaseRepository
) {
    @Transactional(readOnly = true)
    fun stats(days: Int, today: LocalDate = LocalDate.now()): Stats {
        val from = today.minusDays(days - 1L)
        val start = from.atStartOfDay()
        fun hits(type: String, a: LocalDateTime, b: LocalDateTime) = requests.hits(type, a, b).filter { it.program != Visitors.BOT }
        val end = today.plusDays(1).atStartOfDay()
        val downloads = hits("DOWNLOAD", start, end)
        val versions = releases.findAll().flatMap { r -> r.files.mapNotNull { f -> f.imageId?.let { it to r.version } } }.toMap()
        val infos = images.findAllById(downloads.mapNotNull { it.imageId }.toSet())
            .associate { it.id!! to ImageInfo(it.name, versions[it.id], it.category?.name) }
        return summarize(from, today, downloads, hits("LIST", start, end), infos,
            hits("DOWNLOAD", start.minusDays(days.toLong()), start).size, hits("LIST", start.minusDays(days.toLong()), start).size)
    }

    companion object {
        fun summarize(from: LocalDate, to: LocalDate, downloads: List<Hit>, lists: List<Hit>, infos: Map<UUID, ImageInfo>, before: Int, listsBefore: Int): Stats {
            fun ranking(name: (Hit) -> String?) = downloads.groupingBy { name(it) ?: "" }.eachCount()
                .map { Count(it.key, it.value) }.sortedWith(compareByDescending<Count> { it.count }.thenBy { it.name })
            val perDay = downloads.groupingBy { it.time.toLocalDate() }.eachCount()
            return Stats(from, to, downloads.size, before,
                // Older entries have no visitor: each counts
                downloads.mapIndexed { i, h -> listOf(h.time.toLocalDate(), h.imageId, h.visitor ?: i) }.toSet().size,
                lists.size, listsBefore,
                generateSequence(from) { it.plusDays(1) }.takeWhile { it <= to }.map { DayCount(it, perDay[it] ?: 0) }.toList(),
                ranking { infos[it.imageId]?.name }, ranking { infos[it.imageId]?.version }, ranking { infos[it.imageId]?.device },
                ranking { it.country }, ranking { it.program })
        }
    }
}

/** For admins, see SecurityConfig */
@RestController
class StatsController(private val service: StatsService) {
    @GetMapping("/api/stats")
    fun stats(@RequestParam(defaultValue = "30") days: Int) = service.stats(days.coerceIn(1, 366))
}
