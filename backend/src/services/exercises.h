#pragma once

#include <cstdint>
#include <string_view>
#include <vector>

#include "db/exercises.h"

namespace services {

db::Exercise create_exercise(db::Database& db, std::int64_t user_id, std::string_view name);

std::vector<db::Exercise> list_exercises(db::Database& db, std::int64_t user_id);

}  // namespace services
