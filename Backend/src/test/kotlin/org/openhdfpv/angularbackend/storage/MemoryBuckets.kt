package org.openhdfpv.angularbackend.storage

import org.openhdfpv.angularbackend.release.StoredFile
import org.openhdfpv.angularbackend.release.Upload
import java.io.InputStream
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Buckets in memory, by bucket name. */
class MemoryBuckets : Buckets {
    val buckets = ConcurrentHashMap<String, MemoryBucket>()
    /** Bucket names that cannot be reached */
    val broken = mutableSetOf<String>()
    val secrets = ConcurrentHashMap<String, String>()

    override fun of(location: StorageLocation, secret: String): Bucket {
        secrets[location.bucket] = secret
        // A real S3 server on this machine, see UploadPartsTests
        if (location.endpoint.startsWith("http://127.0.0.1")) return S3Bucket(location, secret)
        return bucket(location.bucket).also { it.base = location.publicUrl.trimEnd('/') + "/" }
    }

    fun bucket(name: String): MemoryBucket = buckets.getOrPut(name) { MemoryBucket(name) }.also { it.owner = this }
}

class MemoryBucket(val name: String) : Bucket {
    lateinit var owner: MemoryBuckets
    var base = "https://$name.invalid/"
    val files = ConcurrentHashMap<String, ByteArray>()
    private val parts = ConcurrentHashMap<String, MutableMap<Int, ByteArray>>()

    private fun up() = check(name !in owner.broken) { "$name cannot be reached" }
    override fun check() = up()
    override fun createIfMissing() = up()
    override fun presignPut(key: String, size: Long, sha256: String) = Upload("https://upload.invalid/$name/$key", emptyMap())
    override fun startCheckedParts(key: String) = startParts(key)
    override fun presignPart(key: String, uploadId: String, number: Int, size: Long, sha256: String) = Upload("https://upload.invalid/$name/$key?part=$number&size=$size", mapOf("sum" to sha256))
    override fun finishCheckedParts(key: String, uploadId: String, parts: List<StoredPart>) = finishParts(key, uploadId, parts.map { it.etag })
    /** How often a whole file was read for its checksum */
    var inspected = 0
    override fun inspect(key: String): StoredFile? { up(); inspected++; return files[key]?.let { StoredFile(it.size.toLong(), sha256(it.inputStream())) } }
    override fun size(key: String): Long? { up(); return files[key]?.size?.toLong() }
    override fun open(key: String): InputStream { up(); return (files[key] ?: error("no $key")).inputStream() }
    override fun put(key: String, input: InputStream, size: Long) { up(); files[key] = input.readNBytes(size.toInt()) }
    override fun delete(key: String) { up(); files.remove(key) }
    override fun list(prefix: String) = files.entries.filter { it.key.startsWith(prefix) }.sortedBy { it.key }
        .map { ObjectInfo(it.key, it.value.size.toLong(), Instant.EPOCH) }.asSequence()
    override fun startParts(key: String) = UUID.randomUUID().toString().also { parts[it] = sortedMapOf() }
    override fun putPart(key: String, uploadId: String, number: Int, input: InputStream, size: Long): String {
        up(); parts.getValue(uploadId)[number] = input.readNBytes(size.toInt()); return "etag$number"
    }
    override fun finishParts(key: String, uploadId: String, etags: List<String>) {
        val all = parts.remove(uploadId)!!
        check(all.keys.toList() == (1..etags.size).toList()) { "parts missing" }
        files[key] = all.values.fold(ByteArray(0)) { a, b -> a + b }
    }
    override fun abortParts(key: String, uploadId: String) { parts.remove(uploadId) }
    override fun url(key: String) = base + key
}
