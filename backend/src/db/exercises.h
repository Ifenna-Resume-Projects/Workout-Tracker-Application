#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "db/database.h"

namespace db {

struct Exercise {
    std::int64_t id;
    std::string name;
};

// Throws a unique violation if the user already has an exercise with this name.
Exercise insert_exercise(Database& db, std::int64_t user_id, std::string_view name);

// The user's exercises, sorted by name.
std::vector<Exercise> list_exercises(Database& db, std::int64_t user_id);

bool exercise_exists(Database& db, std::int64_t user_id, std::int64_t exercise_id);

}  // namespace db
