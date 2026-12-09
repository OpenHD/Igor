package org.openhdfpv.angularbackend.storage

import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class StorageTest(val ok: Boolean, val message: String?)

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/storage")
class StorageController(private val service: StorageService) {
    @GetMapping
    fun list() = service.all().map { service.view(it) }

    @PostMapping
    fun create(@RequestBody input: StorageInput) = service.view(service.save(null, input))

    @PutMapping("/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: StorageInput) = service.view(service.save(id, input))

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)

    @PostMapping("/{id}/test")
    fun test(@PathVariable id: UUID) = service.test(id).let { StorageTest(it == null, it) }
}
