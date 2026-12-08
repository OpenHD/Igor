package org.openhdfpv.angularbackend.requeststats

import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import org.springframework.stereotype.Repository
import java.time.LocalDateTime

@Repository
interface RequestRepository : JpaRepository<Request, Long> {
    // Existierende Methoden (für Scheduler usw.)
    fun findByLastCheckedAtIsNull(): List<Request>
    fun findByCountryCode(code: String): List<Request>
    fun findByAsn(asn: String): List<Request>
    fun findByIsTorExitNodeTrue(): List<Request>

    @Query("""SELECT new org.openhdfpv.angularbackend.requeststats.Hit(r.timestamp, r.imageId, r.countryCode, r.program, r.visitor)
        FROM Request r WHERE r.type = :type AND r.timestamp >= :from AND r.timestamp < :to AND (r.imageId IS NOT NULL OR r.type <> 'DOWNLOAD')""")
    fun hits(@Param("type") type: String, @Param("from") from: LocalDateTime, @Param("to") to: LocalDateTime): List<Hit>

    // Neue paginierte Methoden
    fun findByIsTorExitNodeTrue(pageable: Pageable): Page<Request>
}
