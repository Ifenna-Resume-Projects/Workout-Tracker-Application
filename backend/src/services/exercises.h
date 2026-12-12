#pragma once

#include <cstdint>
#include <string_view>
#include <vector>

#include "db/exercises.h"
#include "db/progress.h"

namespace services {

db::Exercise create_exercise(db::Database& db, std::int64_t user_id, std::string_view name);

std::vector<db::Exercise> list_exercises(db::Database& db, std::int64_t user_id);

// The best sets of each day. Throws NotFoundError unless the exercise is the user's.
std::vector<db::ProgressPoint> exercise_progress(db::Database& db, std::int64_t user_id,
                                                 std::int64_t exercise_id);

}  // namespace services
