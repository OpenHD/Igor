package org.openhdfpv.angularbackend.requeststats

import com.maxmind.db.Reader
import nl.basjes.parse.useragent.UserAgentAnalyzer
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import java.io.File
import java.net.InetAddress
import java.security.SecureRandom
import java.time.LocalDate
import java.util.HexFormat
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** What the statistics may know about someone who downloads something. */
@Component
class Visitors(@Value("\${igor.geoip.file}") file: String, private val userAgents: UserAgentAnalyzer) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private var day = LocalDate.MIN
    private var key = ByteArray(32)

    private val countries: Reader? = file.takeIf { it.isNotBlank() }?.let {
        try {
            Reader(File(it))
        } catch (e: Exception) {
            logger.warn("No country statistics, cannot read {}: {}", it, e.message)
            null
        }
    }

    /** The key is new every day and never stored, so nobody can be followed from one day to the next. */
    fun id(ip: String, userAgent: String?): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(keyFor(LocalDate.now()), "HmacSHA256"))
        return HexFormat.of().formatHex(mac.doFinal("$ip $userAgent".toByteArray()), 0, 8)
    }

    @Synchronized
    private fun keyFor(today: LocalDate): ByteArray {
        if (day != today) {
            key = ByteArray(32).also { SecureRandom().nextBytes(it) }
            day = today
        }
        return key
    }

    fun country(ip: String): String? {
        // Only literal addresses, see IpUtils
        if (countries == null || IpUtils.anonymize(ip) == "unknown") return null
        return try {
            val entry = countries.get(InetAddress.getByName(ip.substringBefore('%')), Map::class.java)
            (entry?.get("country") as? Map<*, *>)?.get("iso_code") as? String
        } catch (e: Exception) {
            null
        }
    }

    fun program(userAgent: String?): String {
        if (userAgent.isNullOrBlank()) return "Unknown"
        if (Regex("image-?writer|imager", RegexOption.IGNORE_CASE).containsMatchIn(userAgent)) return "ImageWriter"
        if (TOOL.containsMatchIn(userAgent)) return "Command line"
        // Only what calls itself a bot: unknown programs may well be real downloads
        if (SELF_DECLARED.containsMatchIn(userAgent)) return BOT
        return userAgents.parse(userAgent).getValue("AgentName").takeUnless { it.isNullOrBlank() || it == "??" }?.take(60) ?: "Unknown"
    }

    companion object {
        const val BOT = "Bot"
        private val SELF_DECLARED = Regex("bot|crawl|spider|slurp", RegexOption.IGNORE_CASE)
        private val TOOL = Regex("^(curl|wget|aria2|python|go-http|powershell)", RegexOption.IGNORE_CASE)
    }
}
