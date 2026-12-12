# Workout Tracker

Log strength workouts and see progress per exercise. C++20 backend, SQLite, and a
framework-free TypeScript frontend.

## Build and test

Needs CMake 3.24+ and a C++20 compiler.

```bash
cmake -S backend -B build
cmake --build build -j
ctest --test-dir build --output-on-failure
./build/workout-tracker        # http://localhost:8080/health
```
