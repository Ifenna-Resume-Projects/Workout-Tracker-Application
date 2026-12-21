# The API image. Built from backend/ as the context:  docker build -t workout-tracker-api backend

FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
# Wrapper and build scripts first, so dependency downloads are cached until they change.
COPY gradlew settings.gradle.kts build.gradle.kts ./
COPY gradle gradle
RUN ./gradlew --no-daemon -q dependencies > /dev/null
COPY src src
# Tests run in CI against Postgres; the image only needs the jar.
RUN ./gradlew --no-daemon -q bootJar \
 && java -Djarmode=tools -jar build/libs/*.jar extract --destination /app

FROM eclipse-temurin:21-jre AS runtime
RUN useradd --system --uid 10001 --no-create-home app
WORKDIR /app
COPY --from=build /app /app
# Class data sharing: a training run that starts the context and exits records the classes
# it loaded, and later starts map them instead of parsing them again. On the free tier's
# 0.1 CPU, startup is most of a cold start. The run needs no database: Flyway is off, and
# the connection pool doesn't connect until first use.
RUN java -XX:ArchiveClassesAtExit=app.jsa -Dspring.context.exit=onRefresh \
        -Dspring.flyway.enabled=false -Dapp.auth.jwt-secret=$(head -c 32 /dev/urandom | base64) \
        -jar *.jar > /dev/null \
 && chown -R app /app
USER app
# 512 MB instance: 60% for the heap (Argon2's 16 MiB blocks are heap arrays, so they count
# here), the rest for metaspace, thread stacks and the code cache. Serial GC has the smallest
# footprint and suits a fraction of one CPU; C1 only (TieredStopAtLevel=1) starts faster and
# uses less memory, at a cost in peak speed this API doesn't need.
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss512k -XX:SharedArchiveFile=app.jsa"
EXPOSE 8080
ENTRYPOINT ["sh", "-c", "exec java -jar /app/*.jar"]
