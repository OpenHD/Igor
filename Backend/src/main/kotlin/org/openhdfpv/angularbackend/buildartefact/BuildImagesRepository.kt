package org.openhdfpv.angularbackend.buildartefact

import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import org.springframework.stereotype.Repository
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

@Repository
interface BuildImagesRepository : JpaRepository<ImageEntity, UUID> {
    // Several images may have the same content
    fun findFirstByIsDeletedFalseAndExtractSha256(extractSha256: String): ImageEntity?

    // In the database, so that simultaneous downloads are all counted
    @Transactional
    @Modifying
    @Query("UPDATE ImageEntity i SET i.redirectsCount = i.redirectsCount + 1 WHERE i.id = :id")
    fun countDownload(@Param("id") id: UUID)

    fun findByIsDeletedFalse(): List<ImageEntity>

    @Query(
        """
        SELECT i.* FROM image_entity i
        JOIN image_urls u ON i.id = u.image_id
        WHERE 
            i.is_deleted = false 
            AND u.is_available = true 
            AND split_part(u.url, '/', -1) = :filename
        LIMIT 1
        """,
        nativeQuery = true
    )
    fun findByFilenameCustomQuery(@Param("filename") filename: String): ImageEntity?


}
