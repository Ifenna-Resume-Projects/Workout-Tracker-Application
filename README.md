# Workout Tracker

Log strength workouts and see progress per exercise. C++20 backend, SQLite, and a
framework-free TypeScript frontend.

## Build and test

Needs Node 20+, CMake 3.24+, a C++20 compiler, SQLite 3.37+ and libsodium
(`sudo apt install cmake g++ libsqlite3-dev libsodium-dev pkg-config`).

```bash
cmake -S backend -B build
cmake --build build -j
ctest --test-dir build --output-on-failure
(cd frontend && npm ci && npm run build)
./build/workout-tracker        # then open http://localhost:8080
```
