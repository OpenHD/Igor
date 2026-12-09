package org.openhdfpv.angularbackend.catalog

import jakarta.persistence.*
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
import java.util.UUID

/** A maker of boards, as the ImageWriter groups them: name, order, text and icon come from here. */
@Entity
@Table(name = "manufacturer")
class Manufacturer(
    /** Stays the same: devices refer to it, e.g. raspberry-pi */
    @Column(nullable = false, unique = true) var slug: String,
    @Column(nullable = false) var name: String,
    @Column(nullable = false) var description: String = "",
    /** One of [Manufacturers.ICONS]: the ImageWriter has these built in and loads no pictures from elsewhere */
    @Column(nullable = false) var icon: String = "more",
    @Column(nullable = false) var position: Int = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface ManufacturerRepository : JpaRepository<Manufacturer, UUID> {
    fun findBySlug(slug: String): Manufacturer?
    fun findAllByOrderByPositionAscNameAsc(): List<Manufacturer>
}

data class ManufacturerInput(val slug: String = "", val name: String = "", val description: String = "", val icon: String = "more", val position: Int = 0)
data class ManufacturerView(val id: UUID, val slug: String, val name: String, val description: String, val icon: String, val position: Int) {
    constructor(m: Manufacturer) : this(m.id!!, m.slug, m.name, m.description, m.icon, m.position)
}

@Service
@Transactional
class Manufacturers(private val repo: ManufacturerRepository, private val devices: DeviceRepository) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun all(): List<Manufacturer> = repo.findAllByOrderByPositionAscNameAsc()
    fun bySlug(slug: String): Manufacturer? = repo.findBySlug(slug)

    /** A device names a manufacturer that is not there yet: it is made, at the end of the list */
    fun ensure(slug: String, name: String): Manufacturer = repo.findBySlug(slug)
        ?: repo.save(Manufacturer(slug, name.trim().ifBlank { slug }, icon = DEFAULTS[slug]?.icon ?: "more",
            description = DEFAULTS[slug]?.description ?: "", position = DEFAULTS[slug]?.position ?: ((all().maxOfOrNull { it.position } ?: 0) + 10)))

    fun save(id: UUID?, input: ManufacturerInput): Manufacturer {
        if (!DeviceService.SLUG.matches(input.slug)) fail(HttpStatus.BAD_REQUEST, "slugs have lowercase letters, digits and dashes")
        if (input.name.isBlank()) fail(HttpStatus.BAD_REQUEST, "name is required")
        if (input.icon !in ICONS) fail(HttpStatus.BAD_REQUEST, "icon must be one of ${ICONS.joinToString()}")
        if (listOf(input.name, input.description).any { it.length > 255 }) fail(HttpStatus.BAD_REQUEST, "texts may have 255 characters")
        val m = if (id == null) Manufacturer(input.slug, "") else repo.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        val old = m.slug
        if (id == null || old != input.slug) {
            repo.findBySlug(input.slug)?.let { if (it.id != m.id) fail(HttpStatus.CONFLICT, "There already is a manufacturer ${input.slug}") }
        }
        m.apply { slug = input.slug; name = input.name.trim(); description = input.description.trim(); icon = input.icon; position = input.position }
        val saved = repo.save(m)
        // Devices keep the short name and the name of their manufacturer, for older readers
        devices.findAll().filter { it.manufacturer == old || it.manufacturer == saved.slug }.forEach {
            it.manufacturer = saved.slug; it.manufacturerName = saved.name; devices.save(it)
        }
        return saved
    }

    fun delete(id: UUID) {
        val m = repo.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        if (devices.findAll().any { it.manufacturer == m.slug }) fail(HttpStatus.CONFLICT, "Devices of ${m.name} are still there")
        repo.delete(m)
    }

    data class Default(val position: Int, val icon: String, val description: String)

    companion object {
        /** Icons the ImageWriter has built in (icons/manufacturers/<key>-mono.svg) */
        val ICONS = listOf("openhd", "raspberrypi", "radxa", "luckfox", "orangepi", "orqa", "uxv", "x86", "more")
        /** What the ImageWriter used to have written into its code */
        val DEFAULTS = mapOf(
            "openhd" to Default(10, "openhd", "X20 and X21"),
            "raspberry-pi" to Default(20, "raspberrypi", "Pi 2–5 and Compute Modules"),
            "radxa" to Default(30, "radxa", "ROCK 3, ROCK 5, CM3, Cubie A7 and ZERO 3W"),
            "luckfox" to Default(40, "luckfox", "Aura, Pico and Lyra"),
            "orange-pi" to Default(50, "orangepi", "CM4"),
            "orqa" to Default(60, "orqa", "GCB hardware"),
            "uxv" to Default(70, "uxv", "Module-35 hardware"),
            "x86" to Default(80, "x86", "Intel and AMD systems"),
            "other" to Default(900, "more", "")
        )
    }
}

/** Every manufacturer named by a device gets an entry, with what the ImageWriter knew so far */
@Component
class DefaultManufacturers(private val manufacturers: Manufacturers, private val devices: DeviceRepository) {
    @EventListener(ApplicationReadyEvent::class)
    @Order(100) // after DefaultDevices
    @Transactional
    fun create() {
        devices.findAll().distinctBy { it.manufacturer }.forEach { manufacturers.ensure(it.manufacturer, it.manufacturerName) }
    }
}

/** Reading is public like the devices, changing only for admins, see SecurityConfig */
@RestController
class ManufacturerController(private val service: Manufacturers) {
    @GetMapping("/api/manufacturers")
    fun list() = service.all().map { ManufacturerView(it) }

    @GetMapping("/api/manufacturers/icons")
    fun icons() = Manufacturers.ICONS

    @PostMapping("/api/catalog/manufacturers")
    fun create(@RequestBody input: ManufacturerInput) = ManufacturerView(service.save(null, input))

    @PutMapping("/api/catalog/manufacturers/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: ManufacturerInput) = ManufacturerView(service.save(id, input))

    @DeleteMapping("/api/catalog/manufacturers/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
