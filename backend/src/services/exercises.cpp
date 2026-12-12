#include "services/exercises.h"

#include "services/errors.h"
#include "services/validation.h"

namespace services {

db::Exercise create_exercise(db::Database& db, std::int64_t user_id, std::string_view name) {
    const std::string cleaned = clean_required_text("name", name, 100);
    try {
        return db::insert_exercise(db, user_id, cleaned);
    } catch (const db::Error& e) {
        if (e.is_unique_violation()) {
            throw ConflictError("you already have an exercise called " + cleaned);
        }
        throw;
    }
}

std::vector<db::Exercise> list_exercises(db::Database& db, std::int64_t user_id) {
    return db::list_exercises(db, user_id);
}

std::vector<db::ProgressPoint> exercise_progress(db::Database& db, std::int64_t user_id,
                                                 std::int64_t exercise_id) {
    if (!db::exercise_exists(db, user_id, exercise_id)) {
        throw NotFoundError("exercise not found");
    }
    return db::exercise_progress(db, exercise_id);
}

}  // namespace services
