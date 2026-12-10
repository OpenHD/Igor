package org.openhdfpv.angularbackend.oscategory

import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.stereotype.Repository

@Repository
interface OsCategoryRepository : JpaRepository<OsCategory, Long> {
    fun findByName(name: String): OsCategory?

    @Modifying
    @Query("UPDATE OsCategory c SET c.position = c.position + 1")
    fun incrementAllPositions()

    fun findAllByOrderByPositionAsc(): List<OsCategory>

    /** Also deleted images keep their category, which would block deleting it. */
    @Modifying
    @Query("UPDATE ImageEntity i SET i.category = null WHERE i.category.id = :id")
    fun detachImages(id: Long)

}
