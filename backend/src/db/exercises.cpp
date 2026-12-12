#include "db/exercises.h"

namespace db {

Exercise insert_exercise(Database& db, std::int64_t user_id, std::string_view name) {
    auto row = db.prepare("INSERT INTO exercises (user_id, name) VALUES (?, ?) RETURNING id",
                          user_id, name);
    row.step();
    return {row.integer(0), std::string(name)};
}

std::vector<Exercise> list_exercises(Database& db, std::int64_t user_id) {
    auto row =
        db.prepare("SELECT id, name FROM exercises WHERE user_id = ? ORDER BY name", user_id);
    std::vector<Exercise> exercises;
    while (row.step()) exercises.push_back({row.integer(0), row.text(1)});
    return exercises;
}

bool exercise_exists(Database& db, std::int64_t user_id, std::int64_t exercise_id) {
    return db.prepare("SELECT 1 FROM exercises WHERE id = ? AND user_id = ?", exercise_id, user_id)
        .step();
}

}  // namespace db
