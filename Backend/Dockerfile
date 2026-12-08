# ===== Build =====
FROM eclipse-temurin:25-jdk AS builder
WORKDIR /app
COPY gradlew build.gradle.kts settings.gradle.kts ./
COPY gradle ./gradle
COPY src ./src
RUN chmod +x gradlew && ./gradlew bootJar --no-daemon

# ===== Country database for the statistics: IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0 =====
FROM alpine AS geoip
# This month's, or last month's at the very start of a month. Igor also works without.
RUN mkdir /geoip && now=$(date +%s) && for t in $now $((now - 1209600)); do \
      wget -qO /tmp/db.gz "https://download.db-ip.com/free/dbip-country-lite-$(date -d @$t +%Y-%m).mmdb.gz" \
        && gzip -dc /tmp/db.gz > /geoip/country.mmdb && break; \
    done; [ -s /geoip/country.mmdb ] || { echo "WARNING: no country database"; rm -f /geoip/country.mmdb; }

# ===== Runtime =====
FROM eclipse-temurin:25-jre
WORKDIR /app
COPY --from=builder /app/build/libs/*-SNAPSHOT.jar app.jar
COPY --from=geoip /geoip ./geoip
# Never start with the dev profile in a container: it recreates the database
ENV SPRING_PROFILES_ACTIVE=prod \
    GEOIP_FILE=/app/geoip/country.mmdb \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75"
USER 1000
EXPOSE 8080
CMD ["java", "-jar", "app.jar"]
