package org.openhdfpv.angularbackend.user

import jakarta.persistence.*
import org.springframework.security.core.GrantedAuthority
import org.springframework.security.core.userdetails.UserDetails
import java.util.*

@Entity
@Table(name = "users")
class User(
    @Column(unique = true, nullable = false)
    private var username: String = "",

    @Column(nullable = false)
    private var password: String = "",

    @ElementCollection(fetch = FetchType.EAGER, targetClass = Role::class)
    @CollectionTable(name = "user_roles", joinColumns = [JoinColumn(name = "user_id")])
    @Column(name = "roles")
    @Enumerated(EnumType.STRING)
    var roles: MutableSet<Role> = mutableSetOf()
) {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    var id: UUID? = null

    /** Set for accounts that sign in with GitHub: the numeric id stays when the login name changes. */
    @Column(unique = true)
    var githubId: Long? = null

    /** GitHub login name, for showing; the roles of these accounts come from GitHub at every sign-in. */
    var githubLogin: String? = null

    /** The GitHub tokens of this person, sealed (SecretBox); used to check the membership again later. */
    @Column(length = 1024)
    var githubToken: String? = null
    var githubTokenExpires: java.time.Instant? = null
    @Column(length = 1024)
    var githubRefreshToken: String? = null
    /** Last time GitHub confirmed the roles */
    var githubCheckedAt: java.time.Instant? = null

    fun getUsername(): String = username
    fun getPassword(): String = password
    
    fun updateUsername(newUsername: String) {
        this.username = newUsername
    }
    
    fun updatePassword(newPassword: String) {
        this.password = newPassword
    }
    
    fun updateRoles(newRoles: Set<Role>) {
        this.roles.clear()
        this.roles.addAll(newRoles)
    }
}
