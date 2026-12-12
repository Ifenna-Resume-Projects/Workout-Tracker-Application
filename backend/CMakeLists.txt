cmake_minimum_required(VERSION 3.24)
project(workout_tracker LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE RelWithDebInfo)
endif()

option(SANITIZE "Build with address and undefined behaviour sanitizers" OFF)
if(SANITIZE)
    add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all)
    add_link_options(-fsanitize=address,undefined)
endif()

include(CTest)  # defines BUILD_TESTING

# --- Dependencies, pinned by hash ---------------------------------------------
include(FetchContent)

# HTTPS is handled by a reverse proxy, and compression isn't needed.
set(HTTPLIB_USE_OPENSSL_IF_AVAILABLE OFF)
set(HTTPLIB_USE_ZLIB_IF_AVAILABLE OFF)
set(HTTPLIB_USE_BROTLI_IF_AVAILABLE OFF)
set(HTTPLIB_USE_ZSTD_IF_AVAILABLE OFF)
set(HTTPLIB_INSTALL OFF)
set(CMAKE_POLICY_DEFAULT_CMP0077 NEW)  # let the variables above override option()

FetchContent_Declare(httplib
    URL https://github.com/yhirose/cpp-httplib/archive/refs/tags/v0.70.0.tar.gz
    URL_HASH SHA256=8692d235059c79e96967688f172e9db0ae3a3aebceeeadbe8606f28418775a48
    DOWNLOAD_EXTRACT_TIMESTAMP ON SYSTEM)
FetchContent_Declare(json
    URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
    URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
    DOWNLOAD_EXTRACT_TIMESTAMP ON SYSTEM)
FetchContent_MakeAvailable(httplib json)

find_package(SQLite3 3.37 REQUIRED)  # 3.37 added STRICT tables
find_package(PkgConfig REQUIRED)
pkg_check_modules(SODIUM REQUIRED IMPORTED_TARGET libsodium)

# --- Schema, compiled into the binary -----------------------------------------
set(SCHEMA_FILE ${CMAKE_CURRENT_SOURCE_DIR}/../db/schema.sql)
file(READ ${SCHEMA_FILE} SCHEMA_SQL)
configure_file(src/db/schema.h.in generated/schema.h @ONLY)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${SCHEMA_FILE})

# --- Application --------------------------------------------------------------
# Everything except main() is a library, so the tests can link against it.
add_library(workout_core
    src/db/database.cpp
    src/db/exercises.cpp
    src/db/progress.cpp
    src/db/users.cpp
    src/db/workouts.cpp
    src/http/json.cpp
    src/http/server.cpp
    src/services/auth.cpp
    src/services/exercises.cpp
    src/services/validation.cpp
    src/services/workouts.cpp)
target_include_directories(workout_core PUBLIC src PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/generated)
target_compile_options(workout_core PRIVATE -Wall -Wextra -Wpedantic -Wshadow -Wconversion)
target_link_libraries(workout_core PUBLIC
    httplib::httplib nlohmann_json::nlohmann_json SQLite::SQLite3
    PRIVATE PkgConfig::SODIUM)

add_executable(workout-tracker src/main.cpp)
target_link_libraries(workout-tracker PRIVATE workout_core)

# --- Tests --------------------------------------------------------------------
if(BUILD_TESTING)
    set(INSTALL_GTEST OFF)
    FetchContent_Declare(googletest
        URL https://github.com/google/googletest/archive/refs/tags/v1.18.0.tar.gz
        URL_HASH SHA256=6e3191c1455468b3fc35a417fb565c1c5071aee1b7e7f85e30cf48a98d37d8b5
        DOWNLOAD_EXTRACT_TIMESTAMP ON SYSTEM)
    FetchContent_MakeAvailable(googletest)
    include(GoogleTest)

    add_executable(tests
        tests/auth_test.cpp
        tests/database_test.cpp
        tests/exercises_test.cpp
        tests/http_test.cpp
        tests/progress_test.cpp
        tests/workouts_test.cpp)
    target_link_libraries(tests PRIVATE workout_core GTest::gtest_main)
    gtest_discover_tests(tests)
endif()
