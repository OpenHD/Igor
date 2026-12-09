package org.openhdfpv.angularbackend.user

import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.stereotype.Repository
import java.util.UUID

@Repository
interface UserPersistenceRepository : JpaRepository<User, UUID> {
    fun findByUsername(username: String): User?
    fun findByGithubId(githubId: Long): User?
    fun findByGithubIdNotNull(): List<User>
}
