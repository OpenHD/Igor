# ===== Build =====
FROM eclipse-temurin:25-jdk AS builder
WORKDIR /app
COPY gradlew build.gradle.kts settings.gradle.kts ./
COPY gradle ./gradle
COPY src ./src
RUN chmod +x gradlew && ./gradlew bootJar --no-daemon

# ===== Runtime =====
FROM eclipse-temurin:25-jre
WORKDIR /app
COPY --from=builder /app/build/libs/*-SNAPSHOT.jar app.jar
# Never start with the dev profile in a container: it recreates the database
ENV SPRING_PROFILES_ACTIVE=prod \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75"
USER 1000
EXPOSE 8080
CMD ["java", "-jar", "app.jar"]
