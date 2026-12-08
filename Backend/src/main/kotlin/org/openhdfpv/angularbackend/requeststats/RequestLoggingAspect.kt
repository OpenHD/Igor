package org.openhdfpv.angularbackend.requeststats

import jakarta.servlet.http.HttpServletRequest
import org.aspectj.lang.ProceedingJoinPoint
import org.aspectj.lang.annotation.Around
import org.aspectj.lang.annotation.Aspect
import org.aspectj.lang.annotation.Before
import org.springframework.stereotype.Component
import java.util.UUID

@Aspect
@Component
class RequestLoggingAspect(
    private val requestRepository: RequestRepository,
    private val httpServletRequest: HttpServletRequest,
    private val torCheckService: TorCheckService
) {

    @Around("@annotation(logRequest)")
    fun logRequest(joinPoint: ProceedingJoinPoint, logRequest: LogRequest): Any? {
        val result = joinPoint.proceed()
        val clientIp = IpUtils.resolveClientIp(httpServletRequest)

        val request = Request(
            method = httpServletRequest.method,
            type = logRequest.type,
            uri = httpServletRequest.requestURI,
            queryParams = httpServletRequest.queryString.takeIf { !it.isNullOrEmpty() },
            // Deliberately no headers (they contain logins) and no full IP address
            remoteAddr = IpUtils.anonymize(clientIp),
            clientIp = IpUtils.anonymize(clientIp),
            userAgent = httpServletRequest.getHeader("User-Agent"),
            scheme = httpServletRequest.scheme,
            protocol = httpServletRequest.protocol,
            secure = httpServletRequest.isSecure,
            referer = httpServletRequest.getHeader("Referer"),
            origin = logRequest.origin,
            imageId = httpServletRequest.getAttribute(LogRequest.IMAGE_ID) as? UUID,
            description = logRequest.description,
            // Neue Felder initialisieren
            isTorExitNode = torCheckService.isTorExitNode(clientIp),
            country = null,
            city = null,
            lastCheckedAt = null
        )

        requestRepository.save(request)
        return result
    }
}
