package org.openhdfpv.angularbackend.modules

import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.Id
import jakarta.persistence.Table
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.*
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.server.ResponseStatusException
import java.security.Principal
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Parts of Igor that can be switched off. The core (images, releases, lines, downloads, users) never depends on them:
 * where it shows something of a module, it asks through an interface, like [PrereleaseAccess].
 * Switching off keeps every table; the module's API answers 404 and its jobs pause until it is switched on again.
 */
enum class Module(val id: String, val paths: List<String>) {
    /** Invitations, setups, reports, requests, measurements, confirmations per device; also the way to testing and nightly builds */
    TESTER("tester", listOf("/api/tester/", "/api/tester-team/"));

    companion object { fun of(id: String) = entries.firstOrNull { it.id == id } }
}

@Entity
@Table(name = "igor_module")
class ModuleSetting(
    @Id @Column(length = 40) var id: String = "",
    @Column(nullable = false) var enabled: Boolean = true,
    var changedBy: String? = null,
    var changedAt: Instant? = null
)

interface ModuleSettingRepository : JpaRepository<ModuleSetting, String>

data class ModuleView(val id: String, val enabled: Boolean, val changedBy: String?, val changedAt: Instant?)
data class ModuleInput(val enabled: Boolean = true)

@Service
class Modules(
    private val settings: ModuleSettingRepository,
    /** Start value until someone switches it in Igor, e.g. IGOR_MODULES_TESTER=false */
    @Value("\${igor.modules.tester:true}") private val testerDefault: Boolean
) {
    /** One backend runs (see k8s), so the switch can be kept in memory; [set] updates it */
    private val known = ConcurrentHashMap<Module, Boolean>()

    private fun default(m: Module) = when (m) { Module.TESTER -> testerDefault }

    fun on(m: Module): Boolean = known.getOrPut(m) { settings.findById(m.id).map { it.enabled }.orElse(default(m)) }

    fun all(): List<ModuleView> = Module.entries.map { m ->
        val s = settings.findById(m.id).orElse(null)
        ModuleView(m.id, on(m), s?.changedBy, s?.changedAt)
    }

    fun set(m: Module, enabled: Boolean, by: String): ModuleView {
        val s = settings.findById(m.id).orElse(ModuleSetting(m.id))
        s.enabled = enabled; s.changedBy = by; s.changedAt = Instant.now()
        settings.save(s)
        known[m] = enabled
        return ModuleView(m.id, enabled, by, s.changedAt)
    }

    /** For tests */
    fun forget() = known.clear()
}

/** Everyone may know what is on (the pages need it before signing in); only owners switch, see SecurityConfig */
@RestController
@RequestMapping("/api/modules")
class ModuleController(private val modules: Modules) {
    @GetMapping
    fun all() = modules.all()

    @PutMapping("/{id}")
    fun set(@PathVariable id: String, @RequestBody input: ModuleInput, user: Principal): ModuleView =
        modules.set(Module.of(id) ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "No such module"), input.enabled, user.name)
}

/** The API of a module that is off does not exist */
@Component
class ModuleFilter(private val modules: Modules) : OncePerRequestFilter() {
    override fun shouldNotFilter(request: HttpServletRequest): Boolean {
        val path = request.requestURI.removePrefix(request.contextPath)
        return Module.entries.none { m -> m.paths.any { path.startsWith(it) } }
    }

    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val path = request.requestURI.removePrefix(request.contextPath)
        val off = Module.entries.firstOrNull { m -> m.paths.any { path.startsWith(it) } && !modules.on(m) }
        if (off == null) return chain.doFilter(request, response)
        response.status = HttpStatus.NOT_FOUND.value()
        response.contentType = "application/json"
        response.writer.write("""{"error":"module_off","module":"${off.id}"}""")
    }
}

/**
 * Who may see testing and nightly builds in the ImageWriter and the app feeds.
 * The core only knows the header; a module answers. Without a module that answers, nobody may.
 */
interface PrereleaseAccess {
    /** The name to greet, or null for "released versions only" */
    fun who(token: String?): String?

    companion object { const val HEADER = "X-Igor-Tester" }
}

@Component
class Prereleases(private val providers: List<PrereleaseAccess>) {
    fun who(token: String?): String? = token?.takeIf { it.isNotBlank() }?.let { t -> providers.firstNotNullOfOrNull { it.who(t) } }
}
