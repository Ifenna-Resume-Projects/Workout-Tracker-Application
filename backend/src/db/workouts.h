#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "db/database.h"

namespace db {

struct Set {
    std::int64_t id;
    std::int64_t exercise_id;
    std::int64_t reps;
    double weight_kg;
};

struct Workout {
    std::int64_t id;
    std::string performed_on;  // YYYY-MM-DD
    std::string notes;
    std::vector<Set> sets;
};

Workout insert_workout(Database& db, std::int64_t user_id, std::string_view performed_on,
                       std::string_view notes);

// The user's workouts with their sets, newest first.
std::vector<Workout> list_workouts(Database& db, std::int64_t user_id);

bool workout_exists(Database& db, std::int64_t user_id, std::int64_t workout_id);

Set insert_set(Database& db, std::int64_t workout_id, std::int64_t exercise_id, std::int64_t reps,
               double weight_kg);

}  // namespace db
