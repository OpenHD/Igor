package org.openhdfpv.angularbackend.requeststats

import jakarta.servlet.http.HttpServletRequest
import java.net.Inet4Address
import java.net.InetAddress

object IpUtils {
    /**
     * The sender as seen by the server. Headers such as X-Forwarded-For are not read here, as anyone can send them;
     * behind an ingress, server.forward-headers-strategy puts the right address into remoteAddr.
     */
    fun resolveClientIp(request: HttpServletRequest): String = request.remoteAddr

    /** Shortened (IPv4 /24, IPv6 /48), so that it no longer points to one person but still to the country. */
    fun anonymize(ip: String): String {
        // Only literal addresses: a name would trigger a DNS lookup
        val literal = ip.substringBefore('%').removeSurrounding("[", "]")
        if (!literal.matches(Regex("[0-9a-fA-F:.]+")) || literal.none { it == ':' || it == '.' }) return "unknown"
        return try {
            val address = InetAddress.getByName(literal)
            val bytes = address.address
            for (i in (if (address is Inet4Address) 3 else 6) until bytes.size) bytes[i] = 0
            InetAddress.getByAddress(bytes).hostAddress
        } catch (e: java.net.UnknownHostException) {
            "unknown"
        }
    }
}
