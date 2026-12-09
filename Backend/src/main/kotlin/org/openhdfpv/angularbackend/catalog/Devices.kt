package org.openhdfpv.angularbackend.catalog

import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.util.UUID

data class DeviceInput(
    val slug: String = "", val name: String = "", val manufacturer: String = "", val manufacturerName: String = "",
    val description: String = "", val icon: String = "", val position: Int = 0
)

data class DeviceView(
    val id: UUID, val slug: String, val name: String, val manufacturer: String, val manufacturerName: String,
    val description: String, val icon: String, val position: Int
) {
    constructor(d: Device) : this(d.id!!, d.slug, d.name, d.manufacturer, d.manufacturerName, d.description, d.icon, d.position)
}

@Service
@Transactional
class DeviceService(private val devices: DeviceRepository, private val files: ReleaseFileRepository, private val manufacturers: Manufacturers,
                    private val platforms: org.openhdfpv.angularbackend.release.AppPlatformRepository) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun all(): List<Device> = devices.findAllByOrderByPositionAscNameAsc()
    fun bySlug(slug: String?): Device? = slug?.let { devices.findBySlug(it) }
    private fun used(slug: String) = files.findAllPresent().any { it.device == slug }

    fun save(id: UUID?, input: DeviceInput): Device {
        if (!SLUG.matches(input.slug) || !SLUG.matches(input.manufacturer)) fail(HttpStatus.BAD_REQUEST, "slugs have lowercase letters, digits and dashes")
        if (input.name.isBlank()) fail(HttpStatus.BAD_REQUEST, "name is required")
        if (input.manufacturerName.isBlank() && manufacturers.bySlug(input.manufacturer) == null) fail(HttpStatus.BAD_REQUEST, "a new manufacturer needs a name")
        if (listOf(input.name, input.manufacturerName, input.description, input.icon).any { it.length > 255 }) fail(HttpStatus.BAD_REQUEST, "texts may have 255 characters")
        val device = if (id == null) Device(input.slug, "", "", "") else devices.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        if (device.slug != input.slug || id == null) {
            devices.findBySlug(input.slug)?.let { if (it.id != device.id) fail(HttpStatus.CONFLICT, "There already is a device ${input.slug}") }
            platforms.findBySlug(input.slug)?.let { fail(HttpStatus.CONFLICT, "${input.slug} is a platform of ${it.app.name}") }
            if (id != null && used(device.slug)) fail(HttpStatus.CONFLICT, "Files use ${device.slug}, so it cannot be renamed")
        }
        // The manufacturer list decides the name; a new one is made from what was typed
        val maker = manufacturers.ensure(input.manufacturer, input.manufacturerName)
        device.apply {
            slug = input.slug; name = input.name.trim(); manufacturer = maker.slug; manufacturerName = maker.name
            description = input.description.trim(); icon = input.icon.trim(); position = input.position
        }
        return devices.save(device)
    }

    fun delete(id: UUID) {
        val device = devices.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        if (used(device.slug)) fail(HttpStatus.CONFLICT, "Files use ${device.slug}")
        devices.delete(device)
    }

    companion object {
        val SLUG = Regex("[a-z0-9][a-z0-9-]{0,62}")
    }
}

/** The boards the ImageWriter knew before Igor had devices, so there is something to start with */
@Component
class DefaultDevices(private val devices: DeviceRepository) {
    @EventListener(ApplicationReadyEvent::class)
    @org.springframework.core.annotation.Order(0) // before DefaultManufacturers
    @Transactional
    fun create() {
        if (devices.count() > 0) return
        val makers = mapOf(
            "openhd" to "OpenHD Hardware", "raspberry-pi" to "Raspberry Pi", "radxa" to "Radxa", "luckfox" to "Luckfox",
            "orange-pi" to "Orange Pi", "orqa" to "Orqa", "uxv" to "UXV", "x86" to "x86 / PC", "other" to "Other Hardware"
        )
        listOf(
            Triple("x20", "X20", "openhd"), Triple("x21", "X21", "openhd"),
            Triple("raspberry-pi-2-4", "Raspberry Pi 2–4", "raspberry-pi"), Triple("raspberry-cm3-4", "Compute Module 3 / 4", "raspberry-pi"),
            Triple("raspberry-cm0", "Raspberry CM0", "raspberry-pi"), Triple("raspberry-pi-5", "Raspberry Pi 5", "raspberry-pi"),
            Triple("rock5a", "ROCK 5A", "radxa"), Triple("rock5b", "ROCK 5B", "radxa"), Triple("rock3a", "ROCK 3A", "radxa"),
            Triple("rock3b", "ROCK 3B", "radxa"), Triple("rock3c", "ROCK 3C", "radxa"), Triple("rock-cm3", "ROCK CM3", "radxa"),
            Triple("ochin-v1", "CM3 on OCHIN V1", "radxa"), Triple("ochin-v2", "CM3 on OCHIN V2", "radxa"),
            Triple("cubie-a7", "Cubie A7", "radxa"), Triple("zero3w", "ZERO 3W", "radxa"),
            Triple("aura", "Aura", "luckfox"), Triple("pico", "Pico", "luckfox"), Triple("lyra", "Lyra", "luckfox"),
            Triple("orange-pi-zero-3w", "Zero 3W", "orange-pi"), Triple("orange-pi-cm4", "CM4", "orange-pi"),
            Triple("gcb", "GCB", "orqa"), Triple("module-35", "Module-35", "uxv"),
            Triple("x86", "Intel / AMD systems", "x86"), Triple("jetson", "NVIDIA Jetson", "other")
        ).forEachIndexed { i, (slug, name, maker) ->
            devices.save(Device(slug, name, maker, makers.getValue(maker), position = (i + 1) * 10))
        }
    }
}

/** Reading is public (the ImageWriter and CI may look them up), changing only for admins, see SecurityConfig */
@RestController
class DeviceController(private val service: DeviceService) {
    @GetMapping("/api/devices")
    fun list() = service.all().map { DeviceView(it) }

    @PostMapping("/api/catalog/devices")
    fun create(@RequestBody input: DeviceInput) = DeviceView(service.save(null, input))

    @PutMapping("/api/catalog/devices/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: DeviceInput) = DeviceView(service.save(id, input))

    @DeleteMapping("/api/catalog/devices/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
