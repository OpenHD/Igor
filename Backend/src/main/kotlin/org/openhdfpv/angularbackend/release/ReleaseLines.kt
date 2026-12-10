package org.openhdfpv.angularbackend.release

import jakarta.persistence.*
import org.openhdfpv.angularbackend.catalog.Versions
import org.openhdfpv.angularbackend.ci.ReleaseSettings
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.core.annotation.Order
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.time.LocalDate
import java.util.UUID

/**
 * DEVELOPMENT: the next big release, built from its branch, not released yet.
 * STABLE: what everybody should use. MAINTENANCE: an older line that still gets fixes. ENDED: no more builds.
 */
enum class LineStatus(val supported: Boolean) { DEVELOPMENT(true), STABLE(true), MAINTENANCE(true), ENDED(false) }

/**
 * A release line such as "3.0 Albatros": all versions that start with its prefix, from the first nightly to the last fix.
 * Several lines run at the same time, at least the stable one and the one for the next big release.
 */
@Entity
@Table(name = "release_line", uniqueConstraints = [UniqueConstraint(columnNames = ["product", "slug"])])
class ReleaseLine(
    /** IMAGES, or the slug of an app */
    @Column(nullable = false, length = 60) var product: String,
    /** Stays the same, releases refer to it; e.g. 3.0 */
    @Column(nullable = false, length = 60) var slug: String,
    @Column(nullable = false) var name: String,
    /** Versions that start with it belong to the line: 3.0 takes 3.0-beta4, 3.0.1 and 3.0, not 3.01 */
    @Column(nullable = false, length = 60) var prefix: String,
    /** Where its builds come from now; changes when a line becomes stable */
    var branch: String? = null,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var status: LineStatus = LineStatus.DEVELOPMENT,
    /** When it is meant to be released (development) */
    var targetDate: LocalDate? = null,
    /** Until when it gets fixes (maintenance) */
    var supportUntil: LocalDate? = null,
    @Column(nullable = false, columnDefinition = "text default '' not null") var description: String = "",
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    fun takes(version: String) = version.startsWith(prefix) &&
        (version.length == prefix.length || !prefix.last().isDigit() || !version[prefix.length].isDigit())
}

interface ReleaseLineRepository : JpaRepository<ReleaseLine, UUID> {
    fun findByProduct(product: String): List<ReleaseLine>
    fun findByProductAndSlug(product: String, slug: String): ReleaseLine?
}

data class LineInput(val product: String = IMAGES, val slug: String = "", val name: String = "", val prefix: String = "",
                     val branch: String? = null, val status: LineStatus = LineStatus.DEVELOPMENT,
                     val targetDate: LocalDate? = null, val supportUntil: LocalDate? = null, val description: String = "")
data class LineView(val id: UUID, val product: String, val slug: String, val name: String, val prefix: String, val branch: String?,
                    val status: LineStatus, val supported: Boolean, val targetDate: LocalDate?, val supportUntil: LocalDate?, val description: String,
                    /** The newest published version in each channel */
                    val latest: Map<Channel, String> = emptyMap(), val releases: Int = 0) {
    constructor(l: ReleaseLine, latest: Map<Channel, String> = emptyMap(), releases: Int = 0) : this(l.id!!, l.product, l.slug, l.name, l.prefix, l.branch,
        l.status, l.status.supported, l.targetDate, l.supportUntil, l.description, latest, releases)
}
/** One line in full: what it is and all its versions, newest first */
data class LineTimeline(val line: LineView, val releases: List<ReleaseView>)
/**
 * The line becomes the stable one. The stable line so far gets [previous] (MAINTENANCE or ENDED) and its own branch
 * [previousBranch]; this line builds from [branch] from now on. [next]: the line for the release after it, if wanted.
 */
data class StableSwitch(val previous: LineStatus = LineStatus.MAINTENANCE, val previousBranch: String? = null,
                        val branch: String? = null, val next: LineInput? = null)

@Service
@Transactional
class ReleaseLines(private val lines: ReleaseLineRepository, private val releases: ReleaseRepository, private val apps: AppRepository) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun check(ok: Boolean, message: String) = if (!ok) fail(HttpStatus.BAD_REQUEST, message) else Unit

    fun all(product: String? = null): List<ReleaseLine> = (if (product == null) lines.findAll() else lines.findByProduct(product)).sortedWith(ORDER)
    fun get(id: UUID): ReleaseLine = lines.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such line") }
    fun bySlug(product: String, slug: String?): ReleaseLine? = slug?.let { lines.findByProductAndSlug(product, it) }

    /**
     * The line a version belongs to: the longest prefix that fits; else the line that builds from [branch], an active one
     * before one that ended and kept its branch (so that builds of an ended line are still refused).
     */
    fun lineFor(product: String, version: String, branch: String? = null, known: List<ReleaseLine> = lines.findByProduct(product)): ReleaseLine? =
        known.filter { it.takes(version) }.maxByOrNull { it.prefix.length }
            ?: branch?.let { b ->
                val own = known.filter { it.branch == b }
                own.filter { it.status.supported }.singleOrNull() ?: own.takeIf { o -> o.none { it.status.supported } }?.singleOrNull()
            }

    /** Gives a release its line, unless it has one or an admin chose none ([NONE]) */
    fun assign(release: Release, again: Boolean = false) {
        if (release.line != null && (!again || release.line == NONE)) return
        release.line = lineFor(release.product, release.version, release.branch)?.slug
    }

    /** CI may not build into a line that has ended */
    fun requireOpen(release: Release) {
        val line = bySlug(release.product, release.line?.takeIf { it != NONE }) ?: return
        if (line.status == LineStatus.ENDED) fail(HttpStatus.CONFLICT, "The line ${line.name} has ended; it takes no more builds")
    }

    fun views(product: String? = null): List<LineView> {
        val all = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED)
        return all(product).map { l ->
            val own = all.filter { it.product == l.product && it.line == l.slug }
            LineView(l, latest(own), own.size)
        }
    }

    private fun latest(own: List<Release>) = own.filter { it.status == ReleaseStatus.PUBLISHED }.groupBy { it.channel }
        .mapValues { (_, list) -> list.maxWith(compareBy<Release, String>(Versions) { it.version }.thenBy { it.publishedAt }).version }

    fun timeline(id: UUID): LineTimeline {
        val line = get(id)
        val own = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).filter { it.product == line.product && it.line == line.slug }
        return LineTimeline(LineView(line, latest(own), own.size),
            own.sortedWith(compareBy<Release, String>(Versions) { it.version }.thenBy { it.createdAt }.reversed()).map { ReleaseView(it) })
    }

    fun save(id: UUID?, input: LineInput): ReleaseLine {
        val product = input.product.trim().ifEmpty { IMAGES }
        check(product == IMAGES || apps.findBySlug(product) != null, "There is no app $product")
        val slug = input.slug.trim()
        val prefix = input.prefix.trim().ifEmpty { slug }
        check(ReleaseService.NAME.matches(slug) && slug.length <= 60, "the slug may only contain letters, digits and . _ -")
        check(ReleaseService.NAME.matches(prefix) && prefix.length <= 60, "the prefix may only contain letters, digits and . _ -")
        check(input.name.isNotBlank() && input.name.length <= 255, "name is required")
        check(input.description.length <= 2000, "the description may have 2000 characters")
        val branch = input.branch?.trim()?.ifEmpty { null }
        check(branch == null || ReleaseService.BRANCH.matches(branch), "branch is not a branch name")
        val line = if (id == null) ReleaseLine(product, slug, "", prefix) else get(id)
        check(id == null || line.product == product, "A line stays with its product")
        // Testers' backport records and links name the line by its slug, so it stays; the name can change
        check(id == null || line.slug == slug, "A line keeps its short name; change its name instead")
        lines.findByProductAndSlug(product, slug)?.let { if (it.id != line.id) fail(HttpStatus.CONFLICT, "There already is a line $slug") }
        lines.findByProduct(product).firstOrNull { it.id != line.id && it.prefix == prefix }
            ?.let { fail(HttpStatus.CONFLICT, "The line ${it.name} already has the prefix $prefix") }
        if (branch != null && input.status.supported) lines.findByProduct(product)
            .firstOrNull { it.id != line.id && it.branch == branch && it.status.supported }
            ?.let { fail(HttpStatus.CONFLICT, "${it.name} builds from $branch; give it another branch first") }
        if (input.status == LineStatus.STABLE) lines.findByProduct(product).firstOrNull { it.id != line.id && it.status == LineStatus.STABLE }
            ?.let { fail(HttpStatus.CONFLICT, "${it.name} is the stable line; use “becomes stable” to switch") }
        line.apply {
            this.slug = slug; name = input.name.trim(); this.prefix = prefix; this.branch = branch; status = input.status
            targetDate = input.targetDate; supportUntil = input.supportUntil; description = input.description.trim()
        }
        val saved = lines.save(line)
        val known = lines.findByProduct(product)
        for (r in releases.findAll().filter { it.product == product && it.status != ReleaseStatus.DELETED }) {
            when {
                // Versions that had no line yet
                r.line == null -> r.line = lineFor(product, r.version, r.branch, known)?.slug
                else -> continue
            }
            releases.save(r)
        }
        return saved
    }

    fun delete(id: UUID) {
        val line = get(id)
        if (releases.findAll().any { it.product == line.product && it.line == line.slug && it.status != ReleaseStatus.DELETED })
            fail(HttpStatus.CONFLICT, "${line.name} has versions; let it end instead")
        lines.delete(line)
    }

    fun makeStable(id: UUID, change: StableSwitch): ReleaseLine {
        val line = get(id)
        if (line.status == LineStatus.ENDED) fail(HttpStatus.CONFLICT, "${line.name} has ended")
        check(change.previous == LineStatus.MAINTENANCE || change.previous == LineStatus.ENDED, "the old stable line is kept up or ends")
        listOf(change.branch, change.previousBranch).filterNotNull().forEach { check(it.isEmpty() || ReleaseService.BRANCH.matches(it), "branch is not a branch name") }
        if (line.status == LineStatus.STABLE) return line
        val before = lines.findByProduct(line.product).filter { it.status == LineStatus.STABLE }
        for (old in before) {
            old.status = change.previous
            // Its branch goes to the new stable line; the old one gets its own or none
            old.branch = if (change.previous == LineStatus.ENDED) null else change.previousBranch?.ifEmpty { null }
            lines.saveAndFlush(old)
        }
        line.status = LineStatus.STABLE
        line.targetDate = null
        change.branch?.let { line.branch = it.ifEmpty { null } }
        lines.saveAndFlush(line)
        change.next?.let { save(null, it.copy(product = line.product, status = LineStatus.DEVELOPMENT)) }
        // Two lines must not build from one branch
        val active = lines.findByProduct(line.product).filter { it.status.supported && it.branch != null }
        active.groupBy { it.branch }.values.firstOrNull { it.size > 1 }
            ?.let { same -> fail(HttpStatus.CONFLICT, "${same.joinToString(" and ") { it.name }} would both build from ${same.first().branch}") }
        return line
    }

    companion object {
        /** Release.line of a release an admin took out of every line; nothing assigns it one again */
        const val NONE = ""
        /** Stable first, then the next one, then the older ones still kept up, then the ended ones; newer before older */
        val ORDER: Comparator<ReleaseLine> = compareBy<ReleaseLine> { listOf(LineStatus.STABLE, LineStatus.DEVELOPMENT, LineStatus.MAINTENANCE, LineStatus.ENDED).indexOf(it.status) }
            .thenComparator { a, b -> Versions.compare(b.prefix, a.prefix) }
        private val MINOR = Regex("^(\\d+)\\.(\\d+)")
        private val WORD = Regex("^[-_.]([A-Za-z]{3,})")
        private val NOT_A_NAME = setOf("beta", "alpha", "rc", "dev", "nightly", "test", "testing", "evo", "release")

        /** 2.6 from 2.6.4; null for versions that do not start with two numbers */
        fun minor(version: String) = MINOR.find(version)?.value

        /** The code name in versions like 3.0-albatros-beta4 */
        fun codeName(prefix: String, versions: List<String>): String? = versions.asSequence()
            .mapNotNull { v -> WORD.find(v.removePrefix(prefix))?.groupValues?.get(1)?.lowercase() }
            .firstOrNull { it !in NOT_A_NAME }?.replaceFirstChar { it.uppercase() }
    }
}

/**
 * Once, for installations from before lines: a line for each x.y the images have. The newest with a release is stable
 * (branch master), older ones have ended, newer ones are in development (the newest from dev-release).
 */
@Component
class DefaultLines(private val lines: ReleaseLineRepository, private val releases: ReleaseRepository, private val settings: ReleaseSettingsRepository) {
    @EventListener(ApplicationReadyEvent::class)
    @Order(200)
    @Transactional
    fun create() {
        val done = settings.findById(1).orElseGet { ReleaseSettings() }
        if (done.linesCreated) return
        done.linesCreated = true
        settings.save(done)
        if (lines.findByProduct(IMAGES).isNotEmpty()) return
        val all = releases.findAll().filter { it.product == IMAGES && it.status != ReleaseStatus.DELETED }
        val byMinor = all.groupBy { ReleaseLines.minor(it.version) }.filterKeys { it != null }.mapKeys { it.key!! }
        if (byMinor.isEmpty()) return
        val prefixes = byMinor.keys.sortedWith(Versions)
        val stable = prefixes.lastOrNull { p -> byMinor[p]!!.any { it.channel == Channel.RELEASE && it.status == ReleaseStatus.PUBLISHED } }
        val newest = prefixes.last()
        for (p in prefixes) {
            val status = when {
                p == stable -> LineStatus.STABLE
                stable != null && Versions.compare(p, stable) < 0 -> LineStatus.ENDED
                else -> LineStatus.DEVELOPMENT
            }
            val branch = when {
                status == LineStatus.STABLE -> "master"
                status == LineStatus.DEVELOPMENT && p == newest -> "dev-release"
                else -> null
            }
            val name = ReleaseLines.codeName(p, byMinor[p]!!.map { it.version })?.let { "$p $it" } ?: p
            lines.save(ReleaseLine(IMAGES, p, name, p, branch, status))
        }
        val known = lines.findByProduct(IMAGES)
        for (r in all.filter { it.line == null }) {
            r.line = known.filter { it.takes(r.version) }.maxByOrNull { it.prefix.length }?.slug
            releases.save(r)
        }
    }
}

/** For admins, see SecurityConfig. The feeds carry the lines for everyone else. */
@RestController
@RequestMapping("/api/release-lines")
class ReleaseLineController(private val service: ReleaseLines) {
    @GetMapping
    fun list(@RequestParam(required = false) product: String?) = service.views(product)

    @GetMapping("/{id}")
    fun timeline(@PathVariable id: UUID) = service.timeline(id)

    @PostMapping
    fun create(@RequestBody input: LineInput) = service.save(null, input).let { l -> service.views(l.product).single { it.id == l.id } }

    @PutMapping("/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: LineInput) = service.save(id, input).let { l -> service.views(l.product).single { it.id == l.id } }

    @PostMapping("/{id}/stable")
    fun stable(@PathVariable id: UUID, @RequestBody change: StableSwitch) = service.makeStable(id, change).let { l -> service.views(l.product) }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
