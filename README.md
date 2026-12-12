# Workout Tracker

Log strength workouts and see progress per exercise. C++20 backend, SQLite, and a
framework-free TypeScript frontend.

## Build and test

Needs CMake 3.24+, a C++20 compiler and SQLite 3.37+
(`sudo apt install cmake g++ libsqlite3-dev`).

```bash
cmake -S backend -B build
cmake --build build -j
ctest --test-dir build --output-on-failure
./build/workout-tracker        # http://localhost:8080/health
```
