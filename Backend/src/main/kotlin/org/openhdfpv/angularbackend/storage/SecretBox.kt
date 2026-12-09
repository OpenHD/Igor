package org.openhdfpv.angularbackend.storage

import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Encrypts storage secrets before they go into the database (AES-GCM).
 * The key comes from STORAGE_SECRET_KEY, or, if that is not set, from the JWT secret.
 * Changing it makes stored secrets unreadable: they then have to be entered again.
 */
@Component
class SecretBox(
    @Value("\${igor.storage.secret-key:}") storageKey: String,
    @Value("\${jwt.secret}") jwtSecret: String
) {
    private val key = SecretKeySpec(
        MessageDigest.getInstance("SHA-256").digest("igor-storage:${storageKey.ifBlank { jwtSecret }}".toByteArray()), "AES"
    )
    private val random = SecureRandom()

    fun seal(plain: String): String {
        val iv = ByteArray(12).also(random::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv)) }
        return "v1:" + Base64.getEncoder().encodeToString(iv + cipher.doFinal(plain.toByteArray()))
    }

    /** null if it was sealed with another key */
    fun open(sealed: String): String? = try {
        val bytes = Base64.getDecoder().decode(sealed.removePrefix("v1:"))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            .apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12)) }
        String(cipher.doFinal(bytes, 12, bytes.size - 12))
    } catch (e: Exception) {
        null
    }
}
