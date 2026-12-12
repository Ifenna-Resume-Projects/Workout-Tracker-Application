#include "db/workouts.h"

namespace db {

Workout insert_workout(Database& db, std::int64_t user_id, std::string_view performed_on,
                       std::string_view notes) {
    auto row = db.prepare(
        "INSERT INTO workouts (user_id, performed_on, notes) VALUES (?, ?, ?) RETURNING id",
        user_id, performed_on, notes);
    row.step();
    return {row.integer(0), std::string(performed_on), std::string(notes), {}};
}

std::vector<Workout> list_workouts(Database& db, std::int64_t user_id) {
    // One query for everything: each row is a set, or a workout that has none yet.
    auto row = db.prepare(
        "SELECT w.id, w.performed_on, w.notes, s.id, s.exercise_id, s.reps, s.weight_kg "
        "FROM workouts w LEFT JOIN sets s ON s.workout_id = w.id "
        "WHERE w.user_id = ? ORDER BY w.performed_on DESC, w.id DESC, s.id",
        user_id);

    std::vector<Workout> workouts;
    while (row.step()) {
        const std::int64_t workout_id = row.integer(0);
        if (workouts.empty() || workouts.back().id != workout_id) {
            workouts.push_back({workout_id, row.text(1), row.text(2), {}});
        }
        if (!row.is_null(3)) {
            workouts.back().sets.push_back(
                {row.integer(3), row.integer(4), row.integer(5), row.real(6)});
        }
    }
    return workouts;
}

bool workout_exists(Database& db, std::int64_t user_id, std::int64_t workout_id) {
    return db.prepare("SELECT 1 FROM workouts WHERE id = ? AND user_id = ?", workout_id, user_id)
        .step();
}

Set insert_set(Database& db, std::int64_t workout_id, std::int64_t exercise_id, std::int64_t reps,
               double weight_kg) {
    auto row = db.prepare(
        "INSERT INTO sets (workout_id, exercise_id, reps, weight_kg) VALUES (?, ?, ?, ?) "
        "RETURNING id",
        workout_id, exercise_id, reps, weight_kg);
    row.step();
    return {row.integer(0), exercise_id, reps, weight_kg};
}

}  // namespace db
