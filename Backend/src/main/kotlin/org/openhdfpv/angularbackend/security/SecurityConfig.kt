package org.openhdfpv.angularbackend.security

import org.openhdfpv.angularbackend.release.CiTokenFilter
import org.openhdfpv.angularbackend.release.CiTokenService
import org.openhdfpv.angularbackend.user.UserService
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.security.authentication.AuthenticationManager
import org.springframework.security.authentication.AuthenticationProvider
import org.springframework.security.authentication.dao.DaoAuthenticationProvider
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.http.HttpStatus
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.authentication.HttpStatusEntryPoint
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter
import org.springframework.web.cors.CorsConfiguration
import org.springframework.web.cors.CorsConfigurationSource
import org.springframework.web.cors.UrlBasedCorsConfigurationSource
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration
import org.springframework.security.web.header.writers.ContentSecurityPolicyHeaderWriter
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter
import org.springframework.security.web.header.writers.XXssProtectionHeaderWriter
import org.springframework.security.web.header.writers.frameoptions.XFrameOptionsHeaderWriter

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
class SecurityConfig(
    private val userService: UserService,
    private val jwtUtil: JwtUtil,
    private val rateLimitFilter: RateLimitFilter,
    private val passwordEncoder: PasswordEncoder,
    private val ciTokenService: CiTokenService,
    private val oidc: org.openhdfpv.angularbackend.integrations.GithubOidc,
) {

    @Bean
    fun authenticationProvider(): AuthenticationProvider =
        DaoAuthenticationProvider(userService).apply {
            setPasswordEncoder(passwordEncoder)
        }

    @Bean
    fun authenticationManager(authenticationConfiguration: AuthenticationConfiguration): AuthenticationManager =
        authenticationConfiguration.authenticationManager

    @Bean
    fun securityFilterChain(http: HttpSecurity, corsProperties: CorsProperties): SecurityFilterChain {
        http
            .csrf { csrf -> csrf.disable() }
            .cors { cors -> cors.configurationSource(corsConfigurationSource(corsProperties)) }
            .sessionManagement { session ->
                session.sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            }
            .headers { headers ->
                headers
                    .httpStrictTransportSecurity { hsts ->
                        hsts.includeSubDomains(true).preload(true).maxAgeInSeconds(31536000) // 1 Jahr
                    }
                    .referrerPolicy { rp ->
                        rp.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN)
                    }
                    .contentSecurityPolicy { csp ->
                        // Für GraphiQL im Dev-Env werden 'unsafe-inline' und 'unsafe-eval' benötigt, damit der Editor geladen werden kann
                        csp.policyDirectives("default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; img-src 'self' data:;")
                    }
                    .xssProtection { xss ->
                        xss.headerValue(XXssProtectionHeaderWriter.HeaderValue.ENABLED_MODE_BLOCK)
                    }
                    .addHeaderWriter(XFrameOptionsHeaderWriter(XFrameOptionsHeaderWriter.XFrameOptionsMode.DENY))
            }
            .securityContext { context ->
                // Verhindert 403-Fehler bei asynchronen Dispatches (wie GraphQL-Queries & /error Weiterleitungen) unter Spring Security 6/7
                context.requireExplicitSave(false)
            }
            // "Not logged in" is 401; the default 403 looks like missing rights
            .exceptionHandling { it.authenticationEntryPoint(HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)) }
            .authorizeHttpRequests { auth ->
                auth
                    // IP addresses and statistics: not for every account
                    .requestMatchers("/requests", "/requests/**", "/download/image/summary")
                    .hasAnyAuthority("ADMIN", "OWNER")
                    .requestMatchers("/api/ci/**").hasAuthority(CiTokenFilter.AUTHORITY)
                    // Decides who becomes admin: owners only
                    .requestMatchers("/api/github-settings", "/api/github-settings/**", "/api/integrations/app", "/api/integrations/app/**").hasAuthority("OWNER")
                    // Signed by GitHub with the webhook secret
                    .requestMatchers(org.springframework.http.HttpMethod.POST, "/api/github/webhook").permitAll()
                    // Which modules are on: the pages need it before signing in; switching them is for owners
                    .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/modules").permitAll()
                    .requestMatchers("/api/modules", "/api/modules/**").hasAuthority("OWNER")
                    .requestMatchers("/api/stats", "/api/stats/**", "/api/releases", "/api/releases/**", "/api/ci-tokens", "/api/ci-tokens/**",
                        "/api/storage", "/api/storage/**", "/api/catalog/**",
                        "/api/ci-workflows", "/api/ci-workflows/**", "/api/ci-runs", "/api/ci-runs/**", "/api/release-settings", "/api/release-lines", "/api/release-lines/**",
                        "/api/release-targets", "/api/release-targets/**", "/api/runs", "/api/runs/**", "/api/run-retention", "/api/run-retention/**",
                        "/api/integrations", "/api/integrations/**",
                        "/api/tester-team/**")
                    .hasAnyAuthority("ADMIN", "OWNER")
                    .requestMatchers(
                        "/api/auth/**",
                        "/api/tester/**", // checks the token of the tester itself
                        "/api/reports", "/api/reports/**", // diagnostic reports: a code and a key of their own
                        "/api/devices",
                        "/api/manufacturers", "/api/manufacturers/icons",
                        "/api/imagewriter/**",
                        "/api/apps/**",
                        "/api/site/**",
                        "/image_list/**",
                        "/image_lists/**",
                        "/download/**",
                        "/graphql",
                        "/graphql/**",
                        "/graphiql",
                        "/graphiql/**",
                        "/swagger-ui/**",
                        "/swagger-ui.html",
                        "/api-docs/**",
                        "/actuator/health",
                        "/error",
                    ).permitAll()
                    .requestMatchers("/actuator/prometheus").permitAll()
                    .requestMatchers("/actuator/health/**").permitAll()
                    .requestMatchers("/actuator/**").hasAnyAuthority("ADMIN", "OWNER")
                    .anyRequest().authenticated()
            }
            .authenticationProvider(authenticationProvider())
            .addFilterBefore(JwtFilter(jwtUtil, userService), UsernamePasswordAuthenticationFilter::class.java)
            .addFilterBefore(CiTokenFilter(ciTokenService), JwtFilter::class.java)
            .addFilterBefore(org.openhdfpv.angularbackend.integrations.OidcFilter(oidc), JwtFilter::class.java)
            .addFilterBefore(rateLimitFilter, JwtFilter::class.java)
        return http.build()
    }

    @Configuration
    @ConfigurationProperties(prefix = "cors")
    class CorsProperties {
        lateinit var allowedOrigins: String
        lateinit var allowedMethods: String
        lateinit var allowedHeaders: String
        var allowCredentials: Boolean = false
    }

    @Bean
    fun corsConfigurationSource(corsProperties: CorsProperties): CorsConfigurationSource {
        val configuration = CorsConfiguration().apply {
            allowedOriginPatterns = corsProperties.allowedOrigins.split(",").map { it.trim() }
            allowedMethods = corsProperties.allowedMethods.split(",").map { it.trim() }
            allowedHeaders = corsProperties.allowedHeaders.split(",").map { it.trim() }
            this.allowCredentials = corsProperties.allowCredentials
        }
        val source = UrlBasedCorsConfigurationSource()
        // What the website shows: public, read only, from anywhere, without cookies; registered first so it wins
        source.registerCorsConfiguration("/api/site/**", CorsConfiguration().apply {
            allowedOrigins = listOf("*")
            allowedMethods = listOf("GET", "HEAD", "OPTIONS")
            allowCredentials = false
            maxAge = 3600
        })
        source.registerCorsConfiguration("/**", configuration)
        return source
    }



}
