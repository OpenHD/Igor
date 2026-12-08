package org.openhdfpv.angularbackend.release

import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient
import software.amazon.awssdk.regions.Region
import software.amazon.awssdk.services.s3.S3Client
import software.amazon.awssdk.services.s3.S3Configuration
import software.amazon.awssdk.services.s3.model.ChecksumMode
import software.amazon.awssdk.services.s3.model.NoSuchBucketException
import software.amazon.awssdk.services.s3.model.NoSuchKeyException
import software.amazon.awssdk.services.s3.model.S3Exception
import software.amazon.awssdk.services.s3.presigner.S3Presigner
import java.net.URI
import java.security.MessageDigest
import java.time.Duration
import java.util.Base64
import java.util.HexFormat

data class Upload(val url: String, val headers: Map<String, String>)
data class StoredFile(val size: Long, val sha256: String)

/** Where the image files are. */
interface ImageStore {
    val enabled: Boolean
    /** Signed permission to upload exactly the file with this size and checksum. */
    fun upload(key: String, size: Long, sha256: String): Upload
    /** What has really been stored; null if there is nothing. */
    fun inspect(key: String): StoredFile?
    fun delete(key: String)
    fun downloadUrl(key: String): String
    fun owns(url: String): Boolean
    fun exists(url: String): Boolean
}

@Component
class S3ImageStore(
    @Value("\${igor.s3.bucket}") private val bucket: String,
    @Value("\${igor.s3.region}") private val region: String,
    @Value("\${igor.s3.access-key}") private val accessKey: String,
    @Value("\${igor.s3.secret-key}") private val secretKey: String,
    @Value("\${igor.s3.endpoint}") private val endpoint: String,
    @Value("\${igor.s3.upload-endpoint}") private val uploadEndpoint: String,
    @Value("\${igor.s3.download-url}") downloadUrl: String,
    @Value("\${igor.s3.create-bucket}") private val createBucket: Boolean
) : ImageStore {

    private val base = downloadUrl.trimEnd('/') + "/"
    override val enabled = bucket.isNotBlank()

    init {
        require(!enabled || listOf(accessKey, secretKey, endpoint, downloadUrl).all { it.isNotBlank() }) {
            "S3_BUCKET is set, so S3_ENDPOINT, S3_DOWNLOAD_URL, S3_ACCESS_KEY and S3_SECRET_KEY are required"
        }
    }

    private val credentials by lazy { StaticCredentialsProvider.create(AwsBasicCredentials.create(accessKey, secretKey)) }
    private val config = S3Configuration.builder().pathStyleAccessEnabled(true).build()

    private val client: S3Client by lazy {
        S3Client.builder().endpointOverride(URI(endpoint)).region(Region.of(region)).credentialsProvider(credentials)
            .serviceConfiguration(config).httpClientBuilder(UrlConnectionHttpClient.builder()).build()
            .also { if (createBucket) ensureBucket(it) }
    }

    private val presigner: S3Presigner by lazy {
        S3Presigner.builder().endpointOverride(URI(uploadEndpoint.ifBlank { endpoint })).region(Region.of(region))
            .credentialsProvider(credentials).serviceConfiguration(config).build()
    }

    private fun ensureBucket(s3: S3Client) {
        try {
            s3.headBucket { it.bucket(bucket) }
        } catch (e: S3Exception) {
            if (e !is NoSuchBucketException && e.statusCode() != 404) throw e
            s3.createBucket { it.bucket(bucket) }
        }
    }

    override fun upload(key: String, size: Long, sha256: String): Upload {
        client // creates the bucket if wanted
        val signed = presigner.presignPutObject { p ->
            p.signatureDuration(Duration.ofHours(1)).putObjectRequest {
                it.bucket(bucket).key(key).contentLength(size)
                    .checksumSHA256(Base64.getEncoder().encodeToString(HexFormat.of().parseHex(sha256)))
            }
        }
        val headers = signed.signedHeaders()
            .filterKeys { !it.equals("host", true) && !it.equals("content-length", true) }
            .mapValues { it.value.joinToString(",") }
        return Upload(signed.url().toString(), headers)
    }

    override fun inspect(key: String): StoredFile? = try {
        val head = client.headObject { it.bucket(bucket).key(key).checksumMode(ChecksumMode.ENABLED) }
        // Not every S3 server knows the checksum, then read the file
        val sha256 = head.checksumSHA256()?.let { HexFormat.of().formatHex(Base64.getDecoder().decode(it)) } ?: hash(key)
        StoredFile(head.contentLength(), sha256)
    } catch (e: S3Exception) {
        if (e is NoSuchKeyException || e.statusCode() == 404) null else throw e
    }

    private fun hash(key: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        client.getObject { it.bucket(bucket).key(key) }.use { input ->
            val buffer = ByteArray(1 shl 20)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return HexFormat.of().formatHex(digest.digest())
    }

    override fun delete(key: String) {
        client.deleteObject { it.bucket(bucket).key(key) }
    }

    // Keys only contain characters that need no encoding, see ReleaseService
    override fun downloadUrl(key: String) = base + key

    override fun owns(url: String) = enabled && url.startsWith(base)

    override fun exists(url: String) = try {
        client.headObject { it.bucket(bucket).key(url.removePrefix(base)) }
        true
    } catch (e: Exception) {
        false
    }
}
