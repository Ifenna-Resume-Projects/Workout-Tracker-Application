# Workout Tracker

![Backend CI](https://github.com/ekwunifeifenna/Workout-Tracker-Application/actions/workflows/backend-ci.yml/badge.svg)
A web-based strength-training tracker: log workouts, build routines, and track
progress over time. Built to demonstrate production-grade Java backend
development: layered architecture, security, testing, CI/CD, and cloud deployment.

## Tech stack

| Area      | Technology                                             |
|-----------|--------------------------------------------------------|
| Language  | Java 21                                                |
| Framework | Spring Boot 3 (Web, Data JPA, Security, Validation)    |
| Database  | PostgreSQL 16, Flyway migrations                       |s
| Auth      | Stateless JWT (Spring Security OAuth2 Resource Server) |
| Testing   | JUnit 5, Mockito, Testcontainers, MockMvc, JaCoCo      |
| DevOps    | Docker, GitHub Actions (AWS in Phase 4)                |
| Docs      | OpenAPI 3 / Swagger UI                                 |

## Repository layout

```
backend/    Spring Boot API (modular monolith)
frontend/   React + TypeScript client (Phase 3)
docs/       Architecture notes and decision records (ADRs)
```

## Getting started

### Prerequisites
- Java 21
- Docker + Docker Compose

### Run locally
```bash
docker compose up -d                                       # start PostgreSQL
cd backend
./mvnw spring-boot:run -Dspring-boot.run.profiles=local    # start the API
```
API: http://localhost:8080 · Swagger UI: http://localhost:8080/swagger-ui.html

### Run tests
```bash
cd backend
./mvnw verify      # unit + integration tests (Docker must be running)
```
Coverage report: `backend/target/site/jacoco/index.html`

## Roadmap
- [ ] Phase 1: Core API (auth, exercises, workouts)
- [ ] Phase 2: Routines, PRs, progress stats
- [ ] Phase 3: React frontend
- [ ] Phase 4: Docker, CI/CD, AWS, caching, observability
- [ ] Phase 5: Async processing, performance work

## License
Apache License 2.0. See [LICENSE](LICENSE).
