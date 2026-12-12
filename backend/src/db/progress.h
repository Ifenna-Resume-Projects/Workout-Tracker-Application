#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "db/database.h"

namespace db {

// The best sets of one exercise on one day.
struct ProgressPoint {
    std::string date;  // YYYY-MM-DD
    double max_weight_kg;
    std::int64_t max_reps;
};

// One point per day the exercise was done, oldest first.
std::vector<ProgressPoint> exercise_progress(Database& db, std::int64_t exercise_id);

}  // namespace db
