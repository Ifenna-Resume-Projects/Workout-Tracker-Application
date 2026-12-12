FROM node:24-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM ubuntu:24.04 AS backend
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates cmake g++ libsodium-dev libsqlite3-dev make pkg-config
WORKDIR /src
COPY db/ db/
COPY backend/ backend/
RUN cmake -S backend -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF \
    && cmake --build build -j"$(nproc)"

FROM ubuntu:24.04
RUN apt-get update \
    && apt-get install -y --no-install-recommends libsodium23 libsqlite3-0 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system app \
    && install -d -o app /data
WORKDIR /app
COPY --from=backend /src/build/workout-tracker ./
COPY --from=frontend /frontend/index.html /frontend/style.css frontend/
COPY --from=frontend /frontend/dist frontend/dist
ENV HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/data/workout-tracker.db
USER app
VOLUME /data
EXPOSE 8080
CMD ["./workout-tracker"]
