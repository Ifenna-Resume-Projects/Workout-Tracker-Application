# 1. Use a modular monolith

- **Status:** Accepted
- **Date:** 2026-11-21

## Context
The app has several domains (users, exercises, workouts, and later routines and stats).
It is built and run by one developer. Microservices would add network calls,
distributed data, and deployment overhead without any real benefit at this scale.

## Decision
Build one Spring Boot application, organised **by feature**: one Java package per module
(`user`, `exercise`, `workout`). Each module owns its entities, repositories, services and
controllers. Modules call each other only through public **service** methods, never through
another module's repository, and refer to each other's data **by ID** rather than through
JPA relationships.

## Consequences
- One deployable unit: simple to run, test, and deploy.
- Clear boundaries, so a module could later be extracted into its own service.
- Cross-module discipline is a convention. ArchUnit tests could enforce it later.
