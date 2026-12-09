package org.openhdfpv.angularbackend.release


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
