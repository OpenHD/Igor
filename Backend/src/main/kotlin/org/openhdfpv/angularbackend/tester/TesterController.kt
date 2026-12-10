package org.openhdfpv.angularbackend.tester

import org.openhdfpv.angularbackend.modules.Module
import org.openhdfpv.angularbackend.modules.Modules
import org.openhdfpv.angularbackend.modules.PrereleaseAccess
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.IMAGES
import org.openhdfpv.angularbackend.release.buildStamp
import org.openhdfpv.angularbackend.release.lineSlug
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.openhdfpv.angularbackend.release.ReleaseStatus
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import tools.jackson.core.JacksonException
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import tools.jackson.databind.node.ArrayNode
import java.security.MessageDigest
import java.security.Principal
import java.security.SecureRandom
import java.time.Duration
import java.time.Instant
import java.util.HexFormat
import java.util.UUID

data class JoinRequest(val code: String = "", val name: String = "")
data class Joined(val token: String, val name: String)
data class EntryRequest(val kind: EntryKind, val ref: String, val body: JsonNode)
data class EntryView(val kind: EntryKind, val ref: String, val body: JsonNode, val who: String, val name: String, val mine: Boolean)
data class VersionFile(val name: String, val imageId: UUID)
/** [build]: which builds the version's files come from now; a new build changes it, and testers confirm the build they chose */
/** A release line that is still kept up, for the team's choice where a fix has to go */
/** prefix: versions starting with it belong to the line, also those no longer in the version list */
data class LineInfo(val id: String, val name: String, val status: String, val prefix: String = id)
data class VersionView(val id: String, val stable: Boolean, val date: Instant, val files: List<VersionFile>, val build: String? = null,
                       /** Release line, e.g. 3.0, its name and status (development, stable, maintenance, ended) */
                       val line: String? = null, val lineName: String? = null, val lineStatus: String? = null)
data class InviteRequest(val label: String = "", val days: Long = 60)
data class InviteView(val id: UUID, val code: String, val label: String, val expiresAt: Instant, val joined: Int)
data class TesterView(val id: UUID, val name: String, val invitedBy: String, val createdAt: Instant, val entries: Long)

@Service
class TesterService(
    private val invites: TesterInviteRepository, private val testers: TesterRepository, private val entries: TesterEntryRepository,
    private val releases: ReleaseRepository, private val bodies: EntryBodies, private val json: JsonMapper,
    private val files: TesterFileService,
    private val lines: org.openhdfpv.angularbackend.release.ReleaseLineRepository
) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private val random = SecureRandom()

    @Transactional
    fun join(request: JoinRequest): Joined {
        val invite = invites.findByCode(request.code)?.takeIf { it.expiresAt.isAfter(Instant.now()) }
            ?: fail(HttpStatus.NOT_FOUND, "This invitation is not valid")
        val name = request.name.trim()
        // Nobody should look like the team
        if (name.isEmpty() || name.length > 30 || name.any { it.isISOControl() } || "openhd" in name.lowercase().filter { it.isLetter() }) {
            fail(HttpStatus.BAD_REQUEST, "Please choose another name")
        }
        val token = "igor_t_" + HexFormat.of().formatHex(ByteArray(32).also { random.nextBytes(it) })
        testers.save(Tester(name, hash(token), invite.label))
        invite.joined++
        return Joined(token, name)
    }

    fun tester(token: String?): Tester = token?.let { testers.findByHash(hash(it)) } ?: fail(HttpStatus.UNAUTHORIZED, "Not joined")

    /** Everything everybody said. Testers only see names, setups and what was written. */
    fun all(owner: String, team: Boolean = false): List<EntryView> {
        val names = testers.findAll().associate { it.id.toString() to it.name }
        return entries.findAllByOrderByCreatedAt().map {
            val body = json.readTree(it.body)
            // Others do not even learn that there is a log
            if (!team && it.owner != owner && it.owner != TesterEntry.TEAM) (body["files"] as? ArrayNode)?.removeIf { f -> !FileType.valueOf(f["type"].asString()).forAll }
            EntryView(it.kind, it.ref, body, it.owner, names[it.owner] ?: "OpenHD Team", it.owner == owner)
        }
    }

    @Transactional
    fun put(owner: String, request: EntryRequest) {
        val team = owner == TesterEntry.TEAM
        if (request.kind.byTeam != team) fail(HttpStatus.FORBIDDEN, "Not allowed")
        if (request.ref.isBlank() || request.ref.length > TesterEntry.MAX_REF) fail(HttpStatus.BAD_REQUEST, "Bad ref")
        // Their refs are the addresses of problems and replies: nobody may take one of somebody else
        val start = mapOf(EntryKind.REPORT to "r", EntryKind.POST to "t", EntryKind.TEAM_PROBLEM to "q", EntryKind.TEAM_POST to "t")[request.kind]
        if (start != null) {
            if (!request.ref.matches(Regex("$start\\d{10,16}[a-z0-9-]{0,20}"))) fail(HttpStatus.BAD_REQUEST, "Bad ref")
            if (entries.existsByKindAndRefAndOwnerNot(request.kind, request.ref, owner)) fail(HttpStatus.CONFLICT, "Already taken")
        }
        val body = try {
            bodies.check(owner, request.kind, request.body)
        } catch (e: Exception) {
            if (e is JacksonException || e is IllegalArgumentException) fail(HttpStatus.BAD_REQUEST, "Bad entry")
            throw e
        }
        val old = entries.findByOwnerAndKindAndRef(owner, request.kind, request.ref)
        if (old != null) { old.body = body; return }
        if (!team && entries.countByOwner(owner) >= MAX_ENTRIES) fail(HttpStatus.TOO_MANY_REQUESTS, "Too many entries")
        entries.save(TesterEntry(owner, request.kind, request.ref, body))
    }

    @Transactional
    fun remove(owner: String, kind: EntryKind, ref: String) {
        entries.findByOwnerAndKindAndRef(owner, kind, ref)?.let {
            entries.delete(it)
            entries.flush()
            val ids = json.readTree(it.body)["files"]?.mapNotNull { f -> runCatching { UUID.fromString(f["id"].asString()) }.getOrNull() }.orEmpty()
            if (ids.isNotEmpty()) files.removeUnused(owner, ids)
        }
    }

    @Transactional
    fun removeTester(id: UUID) {
        entries.deleteByOwner(id.toString())
        files.removeAll(id.toString())
        testers.deleteById(id)
    }

    fun lines(): List<LineInfo> = lines.findByProduct(IMAGES)
        .filter { it.status != org.openhdfpv.angularbackend.release.LineStatus.ENDED }
        .sortedWith(org.openhdfpv.angularbackend.release.ReleaseLines.ORDER)
        .map { LineInfo(it.slug, it.name, it.status.name.lowercase(), it.prefix) }

    fun versions(): List<VersionView> {
        val lineOf = lines.findByProduct(IMAGES).associateBy { it.slug }
        return versionsOf { r -> r.line?.let { lineOf[it] } }
    }

    private fun versionsOf(line: (org.openhdfpv.angularbackend.release.Release) -> org.openhdfpv.angularbackend.release.ReleaseLine?): List<VersionView> = listOf(Channel.TESTING, Channel.RELEASE)
        .flatMap { releases.findByProductAndChannelAndStatusOrderByPublishedAtDesc(IMAGES, it, ReleaseStatus.PUBLISHED) }
        .sortedByDescending { it.publishedAt }
        // A test version that became a release appears once, as the release
        .groupBy { it.version }.values.map { same -> same.firstOrNull { it.channel == Channel.RELEASE } ?: same.first() }
        .map { r -> VersionView(r.version, r.channel == Channel.RELEASE, r.publishedAt!!, r.files.filter { it.offered }.mapNotNull { f -> f.imageId?.let { VersionFile(f.name, it) } }, buildStamp(r),
            r.lineSlug, line(r)?.name, line(r)?.status?.name?.lowercase()) }
        .sortedByDescending { it.date }
        // The newest of each line, so that many 3.0 builds do not hide the last versions of 2.6
        .groupBy { it.line }.values.flatMap { it.take(12) }
        .sortedByDescending { it.date }

    fun invites() = invites.findAll().sortedByDescending { it.expiresAt }.map { InviteView(it.id!!, it.code, it.label, it.expiresAt, it.joined) }

    fun invite(request: InviteRequest, by: String): InviteView {
        val label = request.label.trim()
        if (label.isEmpty() || label.length > 60 || request.days !in 1..365) fail(HttpStatus.BAD_REQUEST, "A label is required")
        // No letters that look alike, as codes are also typed
        val code = (1..12).map { "abcdefghjkmnpqrstuvwxyz23456789"[random.nextInt(31)] }.joinToString("")
        val it = invites.save(TesterInvite(code, label, by, Instant.now() + Duration.ofDays(request.days)))
        return InviteView(it.id!!, it.code, it.label, it.expiresAt, it.joined)
    }

    fun testers() = testers.findAll().sortedByDescending { it.createdAt }
        .map { TesterView(it.id!!, it.name, it.invitedBy, it.createdAt, entries.countByOwner(it.id.toString())) }

    companion object {
        private const val MAX_ENTRIES = 1000
        /** The token itself is never stored */
        fun hash(token: String): String = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.toByteArray()))
    }
}

/**
 * For testers. Open to everyone in SecurityConfig, as the token is checked here: it has a header of its own, so that
 * somebody from the team can also be a tester.
 */
@RestController
@RequestMapping("/api/tester")
class TesterController(private val service: TesterService) {
    @GetMapping("/versions")
    fun versions() = service.versions()

    @GetMapping("/lines")
    fun lines() = service.lines()

    @PostMapping("/join")
    fun join(@RequestBody request: JoinRequest) = service.join(request)

    @GetMapping("/entries")
    fun entries(@RequestHeader(HEADER, required = false) token: String?) = service.all(service.tester(token).id.toString())

    @PutMapping("/entries")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun put(@RequestHeader(HEADER, required = false) token: String?, @RequestBody request: EntryRequest) =
        service.put(service.tester(token).id.toString(), request)

    @DeleteMapping("/entries")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun remove(@RequestHeader(HEADER, required = false) token: String?, @RequestParam kind: EntryKind, @RequestParam ref: String) =
        service.remove(service.tester(token).id.toString(), kind, ref)

    /** The tester and everything they said */
    @DeleteMapping("/me")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun leave(@RequestHeader(HEADER, required = false) token: String?) = service.removeTester(service.tester(token).id!!)

    companion object { const val HEADER = PrereleaseAccess.HEADER }
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/tester-team")
class TesterTeamController(private val service: TesterService, private val invites: TesterInviteRepository) {
    @GetMapping("/entries")
    fun entries(@RequestHeader(TesterController.HEADER, required = false) token: String?) =
        service.all(token?.let { runCatching { service.tester(it).id.toString() }.getOrNull() } ?: "", team = true)

    @PutMapping("/entries")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun put(@RequestBody request: EntryRequest) = service.put(TesterEntry.TEAM, request)

    /** Also what testers wrote, with their id as owner */
    @DeleteMapping("/entries")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun remove(@RequestParam kind: EntryKind, @RequestParam ref: String, @RequestParam(defaultValue = TesterEntry.TEAM) owner: String) =
        service.remove(owner, kind, ref)

    @GetMapping("/invites")
    fun invites() = service.invites()

    @PostMapping("/invites")
    fun invite(@RequestBody request: InviteRequest, user: Principal) = service.invite(request, user.name)

    @DeleteMapping("/invites/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun removeInvite(@PathVariable id: UUID) = invites.deleteById(id)

    @GetMapping("/testers")
    fun testers() = service.testers()

    @DeleteMapping("/testers/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun removeTester(@PathVariable id: UUID) = service.removeTester(id)
}

/** Invited testers see testing and nightly builds in the ImageWriter and the app feeds, while the module is on */
@org.springframework.stereotype.Component
class TesterPrereleaseAccess(private val testers: TesterRepository, private val modules: Modules) : PrereleaseAccess {
    override fun who(token: String?): String? =
        if (token == null || !modules.on(Module.TESTER)) null else testers.findByHash(TesterService.hash(token))?.name
}
