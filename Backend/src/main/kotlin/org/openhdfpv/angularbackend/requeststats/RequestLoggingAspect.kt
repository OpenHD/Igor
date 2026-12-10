package org.openhdfpv.angularbackend.requeststats

import jakarta.servlet.http.HttpServletRequest
import org.aspectj.lang.ProceedingJoinPoint
import org.aspectj.lang.annotation.Around
import org.aspectj.lang.annotation.Aspect
import org.slf4j.LoggerFactory
import org.springframework.http.ResponseEntity
import org.springframework.stereotype.Component
import java.util.UUID

/** Deliberately stores neither headers (they contain logins) nor the full IP address. */
@Aspect
@Component
class RequestLoggingAspect(
    private val requestRepository: RequestRepository,
    private val httpServletRequest: HttpServletRequest,
    private val torCheckService: TorCheckService,
    private val visitors: Visitors
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @Around("@annotation(logRequest)")
    fun logRequest(joinPoint: ProceedingJoinPoint, logRequest: LogRequest): Any? {
        val result = joinPoint.proceed()
        val failed = (result as? ResponseEntity<*>)?.statusCode?.isError == true
        if (failed || httpServletRequest.method == "HEAD") return result
        try {
            save(logRequest)
        } catch (e: Exception) {
            // Statistics must never get in the way of a download
            logger.warn("Could not log the request", e)
        }
        return result
    }

    private fun save(logRequest: LogRequest) {
        val ip = IpUtils.resolveClientIp(httpServletRequest)
        val userAgent = httpServletRequest.getHeader("User-Agent")?.take(255)
        requestRepository.save(Request(
            method = httpServletRequest.method,
            type = logRequest.type,
            uri = httpServletRequest.requestURI.take(255),
            remoteAddr = IpUtils.anonymize(ip),
            clientIp = IpUtils.anonymize(ip),
            userAgent = userAgent,
            scheme = httpServletRequest.scheme,
            protocol = httpServletRequest.protocol,
            secure = httpServletRequest.isSecure,
            referer = httpServletRequest.getHeader("Referer")?.substringBefore('?')?.take(255),
            origin = logRequest.origin,
            imageId = httpServletRequest.getAttribute(LogRequest.IMAGE_ID) as? UUID,
            description = logRequest.description,
            isTorExitNode = torCheckService.isTorExitNode(ip),
            countryCode = visitors.country(ip),
            visitor = visitors.id(ip, userAgent),
            program = visitors.program(userAgent)
        ))
    }
}
