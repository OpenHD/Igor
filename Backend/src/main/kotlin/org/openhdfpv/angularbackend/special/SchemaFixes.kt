package org.openhdfpv.angularbackend.special

import org.slf4j.LoggerFactory
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.core.annotation.Order
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Component

/**
 * What the automatic schema update does not do. Hibernate makes a check constraint with the values of an enum
 * when it creates a table, and keeps it when the enum gets new values: then saving a new value fails.
 * Igor checks these values itself, so the constraints go.
 */
@Component
class SchemaFixes(private val jdbc: JdbcTemplate) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @EventListener(ApplicationReadyEvent::class)
    @Order(-100) // before anything that stores data at the start
    fun run() {
        for ((table, column) in ENUMS) try {
            jdbc.execute("ALTER TABLE $table DROP CONSTRAINT IF EXISTS ${table}_${column}_check")
        } catch (e: Exception) {
            logger.warn("Could not remove the check constraint of $table.$column: ${e.message}")
        }
    }

    companion object {
        /** Columns of enums that got new values after their table was made */
        val ENUMS = listOf("image_release_file" to "kind")
    }
}
