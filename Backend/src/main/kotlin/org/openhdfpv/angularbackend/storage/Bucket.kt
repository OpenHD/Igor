package org.openhdfpv.angularbackend.storage

import org.openhdfpv.angularbackend.release.StoredFile
import org.openhdfpv.angularbackend.release.Upload
import org.springframework.stereotype.Component
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider
import software.amazon.awssdk.core.sync.RequestBody
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient
import software.amazon.awssdk.regions.Region
import software.amazon.awssdk.services.s3.S3Client
import software.amazon.awssdk.services.s3.S3Configuration
import software.amazon.awssdk.services.s3.model.ChecksumAlgorithm
import software.amazon.awssdk.services.s3.model.ChecksumMode
import software.amazon.awssdk.services.s3.model.CompletedPart
import software.amazon.awssdk.services.s3.model.NoSuchKeyException
import software.amazon.awssdk.services.s3.model.S3Exception
import software.amazon.awssdk.services.s3.presigner.S3Presigner
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.HexFormat

/** A part as it was uploaded: what storage answered (ETag), and its checksum */
data class StoredPart(val etag: String = "", val sha256: String = "")

data class ObjectInfo(val key: String, val size: Long, val modified: Instant)

/** One bucket of a StorageLocation. Keys are relative to the prefix of the location. */
interface Bucket {
    /** Throws if the bucket cannot be reached with these settings */
    fun check()
    /** Creates the bucket if it does not exist yet */
    fun createIfMissing()
    /** Signed permission to upload exactly the file with this size and checksum */
    fun presignPut(key: String, size: Long, sha256: String): Upload
    /** For files in parts with a checksum each: storage refuses a part that arrives damaged */
    fun startCheckedParts(key: String): String
    fun presignPart(key: String, uploadId: String, number: Int, size: Long, sha256: String): Upload
    fun finishCheckedParts(key: String, uploadId: String, parts: List<StoredPart>)
    /** What is really stored; null if there is nothing */
    fun inspect(key: String): StoredFile?
    /** Size, null if there is nothing */
    fun size(key: String): Long?
    fun open(key: String): InputStream
    /** Stores a stream of known length, in parts if it is large */
    fun put(key: String, input: InputStream, size: Long)
    fun delete(key: String)
    fun list(prefix: String = ""): Sequence<ObjectInfo>
    fun startParts(key: String): String
    fun putPart(key: String, uploadId: String, number: Int, input: InputStream, size: Long): String
    fun finishParts(key: String, uploadId: String, etags: List<String>)
    fun abortParts(key: String, uploadId: String)
    fun url(key: String): String
}

/** Makes the Bucket of a location; replaced in tests */
interface Buckets {
    fun of(location: StorageLocation, secret: String): Bucket
}

@Component
class S3Buckets : Buckets {
    override fun of(location: StorageLocation, secret: String): Bucket = S3Bucket(location, secret)
}

class S3Bucket(location: StorageLocation, secret: String) : Bucket {
    private val bucket = location.bucket
    private val prefix = location.prefix.trim('/').let { if (it.isEmpty()) "" else "$it/" }
    private val base = location.publicUrl.trimEnd('/') + "/"
    private val credentials = StaticCredentialsProvider.create(AwsBasicCredentials.create(location.accessKey, secret))
    private val config = S3Configuration.builder().pathStyleAccessEnabled(true).build()
    private val client = S3Client.builder().endpointOverride(URI(location.endpoint)).region(Region.of(location.region))
        .credentialsProvider(credentials).serviceConfiguration(config).httpClientBuilder(UrlConnectionHttpClient.builder()).build()
    private val presigner by lazy {
        S3Presigner.builder().endpointOverride(URI(location.uploadEndpoint.ifBlank { location.endpoint })).region(Region.of(location.region))
            .credentialsProvider(credentials).serviceConfiguration(config).build()
    }

    private fun full(key: String) = prefix + key

    override fun check() {
        client.headBucket { it.bucket(bucket) }
    }

    override fun createIfMissing() {
        try {
            client.headBucket { it.bucket(bucket) }
        } catch (e: S3Exception) {
            if (e.statusCode() != 404) throw e
            client.createBucket { it.bucket(bucket) }
        }
    }

    override fun presignPut(key: String, size: Long, sha256: String): Upload {
        val signed = presigner.presignPutObject { p ->
            p.signatureDuration(Duration.ofHours(1)).putObjectRequest {
                it.bucket(bucket).key(full(key)).contentLength(size)
                    .checksumSHA256(base64(sha256))
            }
        }
        return Upload(signed.url().toString(), headers(signed.signedHeaders()))
    }

    private fun base64(sha256: String) = Base64.getEncoder().encodeToString(HexFormat.of().parseHex(sha256))
    private fun headers(signed: Map<String, List<String>>) = signed
        .filterKeys { !it.equals("host", true) && !it.equals("content-length", true) }
        .mapValues { it.value.joinToString(",") }

    override fun startCheckedParts(key: String): String =
        client.createMultipartUpload { it.bucket(bucket).key(full(key)).checksumAlgorithm(ChecksumAlgorithm.SHA256) }.uploadId()

    override fun presignPart(key: String, uploadId: String, number: Int, size: Long, sha256: String): Upload {
        val signed = presigner.presignUploadPart { p ->
            p.signatureDuration(Duration.ofHours(1)).uploadPartRequest {
                it.bucket(bucket).key(full(key)).uploadId(uploadId).partNumber(number).contentLength(size).checksumSHA256(base64(sha256))
            }
        }
        return Upload(signed.url().toString(), headers(signed.signedHeaders()))
    }

    override fun finishCheckedParts(key: String, uploadId: String, parts: List<StoredPart>) {
        client.completeMultipartUpload {
            it.bucket(bucket).key(full(key)).uploadId(uploadId).multipartUpload { m ->
                m.parts(parts.mapIndexed { i, p -> CompletedPart.builder().partNumber(i + 1).eTag(p.etag).checksumSHA256(base64(p.sha256)).build() })
            }
        }
    }

    private fun <T> orNull(block: () -> T): T? = try {
        block()
    } catch (e: S3Exception) {
        if (e is NoSuchKeyException || e.statusCode() == 404) null else throw e
    }

    override fun inspect(key: String): StoredFile? = orNull {
        val head = client.headObject { it.bucket(bucket).key(full(key)).checksumMode(ChecksumMode.ENABLED) }
        // Not every S3 server knows the checksum, then read the file
        val sha256 = head.checksumSHA256()?.takeIf { !it.contains('-') }
            ?.let { HexFormat.of().formatHex(Base64.getDecoder().decode(it)) } ?: open(key).use { sha256(it) }
        StoredFile(head.contentLength(), sha256)
    }

    override fun size(key: String): Long? = orNull { client.headObject { it.bucket(bucket).key(full(key)) }.contentLength() }

    override fun open(key: String): InputStream = client.getObject { it.bucket(bucket).key(full(key)) }

    override fun put(key: String, input: InputStream, size: Long) {
        if (size <= PART) {
            client.putObject({ it.bucket(bucket).key(full(key)).contentLength(size) }, RequestBody.fromInputStream(input, size))
            return
        }
        val id = startParts(key)
        try {
            val etags = mutableListOf<String>()
            var left = size
            while (left > 0) {
                val n = minOf(PART, left)
                val buffer = input.readNBytes(n.toInt())
                check(buffer.size.toLong() == n) { "The source ended early" }
                etags += putPart(key, id, etags.size + 1, buffer.inputStream(), n)
                left -= n
            }
            finishParts(key, id, etags)
        } catch (e: Exception) {
            abortParts(key, id)
            throw e
        }
    }

    override fun delete(key: String) {
        client.deleteObject { it.bucket(bucket).key(full(key)) }
    }

    override fun list(prefix: String): Sequence<ObjectInfo> =
        client.listObjectsV2Paginator { it.bucket(bucket).prefix(full(prefix)) }.contents().asSequence()
            .filter { !it.key().endsWith("/") }
            .map { ObjectInfo(it.key().removePrefix(this.prefix), it.size(), it.lastModified()) }

    override fun startParts(key: String): String =
        client.createMultipartUpload { it.bucket(bucket).key(full(key)) }.uploadId()

    override fun putPart(key: String, uploadId: String, number: Int, input: InputStream, size: Long): String =
        client.uploadPart({ it.bucket(bucket).key(full(key)).uploadId(uploadId).partNumber(number).contentLength(size) },
            RequestBody.fromInputStream(input, size)).eTag()

    override fun finishParts(key: String, uploadId: String, etags: List<String>) {
        client.completeMultipartUpload {
            it.bucket(bucket).key(full(key)).uploadId(uploadId).multipartUpload { m ->
                m.parts(etags.mapIndexed { i, etag -> CompletedPart.builder().partNumber(i + 1).eTag(etag).build() })
            }
        }
    }

    override fun abortParts(key: String, uploadId: String) {
        orNull { client.abortMultipartUpload { it.bucket(bucket).key(full(key)).uploadId(uploadId) } }
    }

    // Keys only contain characters that need no encoding, see ReleaseService
    override fun url(key: String) = base + full(key)

    companion object {
        const val PART = 64L shl 20
    }
}

fun sha256(input: InputStream): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(1 shl 20)
    while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
    }
    return HexFormat.of().formatHex(digest.digest())
}
