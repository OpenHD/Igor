package org.openhdfpv.angularbackend.storage

import org.openhdfpv.angularbackend.release.ImageStore
import org.openhdfpv.angularbackend.release.StoredFile
import org.openhdfpv.angularbackend.release.Upload
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import java.net.URI
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

data class StorageInput(
    val name: String = "", val endpoint: String = "", val uploadEndpoint: String = "", val region: String = "",
    val bucket: String = "", val prefix: String = "", val publicUrl: String = "", val accessKey: String = "",
    /** Empty: keep the stored one */
    val secretKey: String = "", val role: StorageRole? = null, val enabled: Boolean = true
)

/** Never contains the secret key */
data class StorageView(
    val id: UUID, val name: String, val endpoint: String, val uploadEndpoint: String, val region: String, val bucket: String,
    val prefix: String, val publicUrl: String, val accessKey: String, val role: StorageRole, val enabled: Boolean,
    /** false: the secret was stored with another STORAGE_SECRET_KEY and has to be entered again */
    val secretReadable: Boolean
)

@Service
@Transactional
class StorageService(
    private val locations: StorageLocationRepository,
    private val box: SecretBox,
    private val buckets: Buckets
) {
    private val cache = ConcurrentHashMap<UUID, Pair<Instant, Bucket>>()
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun all(): List<StorageLocation> = locations.findAll().sortedWith(compareBy({ it.role.ordinal }, { it.name.lowercase() }))
    fun get(id: UUID): StorageLocation = locations.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such storage") }
    fun view(l: StorageLocation) = StorageView(l.id!!, l.name, l.endpoint, l.uploadEndpoint, l.region, l.bucket, l.prefix, l.publicUrl,
        l.accessKey, l.role, l.enabled, box.open(l.secretSealed) != null)

    /** The one new files go to; null if there is none that works */
    fun primary(): StorageLocation? = locations.findByRole(StorageRole.PRIMARY).firstOrNull { it.enabled }
    fun mirrors(): List<StorageLocation> = locations.findByRole(StorageRole.MIRROR).filter { it.enabled }

    /** The bucket of a location, made again after every change */
    fun bucket(location: StorageLocation): Bucket {
        val id = location.id!!
        cache[id]?.let { (stamp, bucket) -> if (stamp == location.updatedAt) return bucket }
        val secret = box.open(location.secretSealed) ?: fail(HttpStatus.CONFLICT, "The secret key of ${location.name} has to be entered again")
        return buckets.of(location, secret).also { cache[id] = location.updatedAt to it }
    }

    fun save(id: UUID?, input: StorageInput): StorageLocation {
        val name = input.name.trim()
        check(name.isNotEmpty() && name.length <= 100, "name is required")
        check(listOf(input.endpoint, input.publicUrl).all { web(it) }, "endpoint and public address must be http(s) addresses")
        check(input.uploadEndpoint.isBlank() || web(input.uploadEndpoint), "the upload address must be an http(s) address")
        check(BUCKET.matches(input.bucket), "bucket names have 3 to 63 lowercase letters, digits, dots and dashes")
        check(input.prefix.length <= 200 && !input.prefix.contains(".."), "the prefix is too long")
        check(input.accessKey.isNotBlank() && input.accessKey.length <= 200 && input.secretKey.length <= 500, "access key is required")
        val role = input.role ?: fail(HttpStatus.BAD_REQUEST, "role is required")
        val location = if (id == null) {
            check(input.secretKey.isNotBlank(), "secret key is required")
            check(!locations.existsByName(name), "There already is a storage with this name")
            StorageLocation(name, "", bucket = "", publicUrl = "", accessKey = "", secretSealed = "", role = role)
        } else get(id)
        if (id != null && location.name != name) check(!locations.existsByName(name), "There already is a storage with this name")
        if (role == StorageRole.PRIMARY && input.enabled) {
            // Only one primary: the previous one keeps its files as a mirror
            locations.findByRole(StorageRole.PRIMARY).filter { it.id != location.id }.forEach {
                it.role = StorageRole.MIRROR; it.updatedAt = Instant.now()
            }
        }
        location.apply {
            this.name = name
            endpoint = input.endpoint.trim().trimEnd('/')
            uploadEndpoint = input.uploadEndpoint.trim().trimEnd('/')
            region = input.region.trim().ifBlank { "us-east-1" }
            bucket = input.bucket
            prefix = input.prefix.trim().trim('/')
            publicUrl = input.publicUrl.trim().trimEnd('/')
            accessKey = input.accessKey.trim()
            if (input.secretKey.isNotBlank()) secretSealed = box.seal(input.secretKey.trim())
            this.role = role
            enabled = input.enabled
            updatedAt = Instant.now()
        }
        return locations.save(location)
    }

    fun delete(id: UUID) {
        val location = get(id)
        if (location.role == StorageRole.PRIMARY && location.enabled) fail(HttpStatus.CONFLICT, "Choose another primary storage first")
        cache.remove(id)
        locations.delete(location)
    }

    /** Tries the settings: null if they work, otherwise what went wrong */
    fun test(id: UUID): String? = try {
        bucket(get(id)).check()
        null
    } catch (e: Exception) {
        e.message ?: e.javaClass.simpleName
    }

    private fun web(address: String) = try {
        URI(address.trim()).let { (it.scheme == "https" || it.scheme == "http") && !it.host.isNullOrBlank() }
    } catch (e: Exception) {
        false
    }

    private fun check(ok: Boolean, message: String) = if (!ok) fail(HttpStatus.BAD_REQUEST, message) else Unit

    companion object {
        private val BUCKET = Regex("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]")
    }
}

/**
 * Until storage is set up in the admin pages, Igor takes it from the S3_* settings.
 * They are only read once, when there is no storage yet.
 */
@Component
class StorageFromSettings(
    private val locations: StorageLocationRepository,
    private val storage: StorageService,
    @Value("\${igor.s3.bucket}") private val bucket: String,
    @Value("\${igor.s3.region}") private val region: String,
    @Value("\${igor.s3.access-key}") private val accessKey: String,
    @Value("\${igor.s3.secret-key}") private val secretKey: String,
    @Value("\${igor.s3.endpoint}") private val endpoint: String,
    @Value("\${igor.s3.upload-endpoint}") private val uploadEndpoint: String,
    @Value("\${igor.s3.download-url}") private val downloadUrl: String,
    @Value("\${igor.s3.create-bucket}") private val createBucket: Boolean
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @EventListener(ApplicationReadyEvent::class)
    fun adopt() {
        if (bucket.isBlank() || locations.count() > 0) return
        require(listOf(accessKey, secretKey, endpoint, downloadUrl).all { it.isNotBlank() }) {
            "S3_BUCKET is set, so S3_ENDPOINT, S3_DOWNLOAD_URL, S3_ACCESS_KEY and S3_SECRET_KEY are required"
        }
        val location = storage.save(null, StorageInput("Igor", endpoint, uploadEndpoint, region, bucket, "", downloadUrl,
            accessKey, secretKey, StorageRole.PRIMARY))
        logger.info("Took over the storage settings as primary storage ${location.name}")
        if (createBucket) storage.bucket(location).createIfMissing()
    }
}

/** For the older parts of Igor: what is in the primary storage */
@Component
class PrimaryImageStore(private val storage: StorageService) : ImageStore {
    private fun primary() = storage.primary() ?: throw ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "No image storage configured")
    private fun bucket() = storage.bucket(primary())
    override val enabled get() = storage.primary() != null
    override fun upload(key: String, size: Long, sha256: String): Upload = bucket().presignPut(key, size, sha256)
    override fun inspect(key: String): StoredFile? = bucket().inspect(key)
    override fun delete(key: String) = bucket().delete(key)
    override fun downloadUrl(key: String) = bucket().url(key)

    private fun owner(url: String) = storage.all().firstOrNull { url.startsWith(storage.bucket(it).url("")) }
    override fun owns(url: String) = try { owner(url) != null } catch (e: Exception) { false }
    override fun exists(url: String) = try {
        owner(url)?.let { val b = storage.bucket(it); b.size(url.removePrefix(b.url(""))) != null } ?: false
    } catch (e: Exception) {
        false
    }
}
