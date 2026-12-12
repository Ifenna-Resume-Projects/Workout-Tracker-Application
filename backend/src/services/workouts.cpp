#include "services/workouts.h"

#include <chrono>

#include "db/exercises.h"
#include "services/errors.h"
#include "services/validation.h"

namespace services {

namespace {

bool is_valid_date(std::string_view text) {
    if (text.size() != 10 || text[4] != '-' || text[7] != '-') return false;

    const auto number = [text](std::size_t start, std::size_t length) {
        int value = 0;
        for (const char c : text.substr(start, length)) {
            if (c < '0' || c > '9') return -1;
            value = value * 10 + (c - '0');
        }
        return value;
    };
    const int year = number(0, 4);
    const int month = number(5, 2);
    const int day = number(8, 2);
    if (year < 0 || month < 0 || day < 0) return false;

    // ok() knows the length of each month, including leap years.
    return std::chrono::year_month_day(std::chrono::year(year),
                                       std::chrono::month(static_cast<unsigned>(month)),
                                       std::chrono::day(static_cast<unsigned>(day)))
        .ok();
}

}  // namespace

db::Workout create_workout(db::Database& db, std::int64_t user_id, std::string_view performed_on,
                           std::string_view notes) {
    if (!is_valid_date(performed_on)) {
        throw ValidationError("performed_on must be a date like 2025-01-31");
    }
    return db::insert_workout(db, user_id, performed_on, clean_text("notes", notes, 1000));
}

std::vector<db::Workout> list_workouts(db::Database& db, std::int64_t user_id) {
    return db::list_workouts(db, user_id);
}

db::Set add_set(db::Database& db, std::int64_t user_id, std::int64_t workout_id,
                std::int64_t exercise_id, std::int64_t reps, double weight_kg) {
    if (reps < 1 || reps > 1000) throw ValidationError("reps must be between 1 and 1000");
    if (!(weight_kg >= 0 && weight_kg <= 1000)) {
        throw ValidationError("weight_kg must be between 0 and 1000");
    }
    if (!db::workout_exists(db, user_id, workout_id)) throw NotFoundError("workout not found");
    if (!db::exercise_exists(db, user_id, exercise_id)) {
        throw ValidationError("exercise_id is not one of your exercises");
    }
    return db::insert_set(db, workout_id, exercise_id, reps, weight_kg);
}

}  // namespace services
