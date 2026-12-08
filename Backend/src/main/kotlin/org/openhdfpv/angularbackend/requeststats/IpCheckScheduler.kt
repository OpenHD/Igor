package org.openhdfpv.angularbackend.requeststats

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import java.time.LocalDateTime


// Sends (shortened) addresses to ip-api.com, so only if switched on
@Service
@ConditionalOnProperty("app.geoip.enabled", havingValue = "true")
class IpCheckScheduler(
    private val requestRepository: RequestRepository,
    private val geoIPService: FreeGeoIPService
) {
    @Scheduled(fixedDelay = 30000)
    fun updateIpData() {
        requestRepository.findByLastCheckedAtIsNull()
            .chunked(50) // Batch-Verarbeitung
            .forEach { batch ->
                batch.forEach { request ->
                    val geoData = geoIPService.getGeoInfo(request.clientIp)

                    request.apply {
                        country = geoData.country
                        countryCode = geoData.countryCode
                        city = geoData.city
                        lat = geoData.lat
                        lon = geoData.lon
                        isp = geoData.isp
                        asn = geoData.asn
                        lastCheckedAt = LocalDateTime.now()
                    }
                }
                requestRepository.saveAll(batch)
            }
    }
}
