#include "db/progress.h"

namespace db {

std::vector<ProgressPoint> exercise_progress(Database& db, std::int64_t exercise_id) {
    auto row = db.prepare(
        "SELECT w.performed_on, max(s.weight_kg), max(s.reps) "
        "FROM sets s JOIN workouts w ON w.id = s.workout_id "
        "WHERE s.exercise_id = ? GROUP BY w.performed_on ORDER BY w.performed_on",
        exercise_id);
    std::vector<ProgressPoint> points;
    while (row.step()) points.push_back({row.text(0), row.real(1), row.integer(2)});
    return points;
}

}  // namespace db
