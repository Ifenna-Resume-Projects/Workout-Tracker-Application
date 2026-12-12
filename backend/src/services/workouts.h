#pragma once

#include <cstdint>
#include <string_view>
#include <vector>

#include "db/workouts.h"

namespace services {

// performed_on must be a real date written as YYYY-MM-DD.
db::Workout create_workout(db::Database& db, std::int64_t user_id, std::string_view performed_on,
                           std::string_view notes);

std::vector<db::Workout> list_workouts(db::Database& db, std::int64_t user_id);

// The workout and the exercise must both belong to the user. A weight of 0 means
// bodyweight.
db::Set add_set(db::Database& db, std::int64_t user_id, std::int64_t workout_id,
                std::int64_t exercise_id, std::int64_t reps, double weight_kg);

}  // namespace services
