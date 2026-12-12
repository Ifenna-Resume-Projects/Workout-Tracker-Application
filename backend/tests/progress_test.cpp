#include "service_test.h"
#include "services/errors.h"
#include "services/exercises.h"
#include "services/workouts.h"

namespace {

using ProgressTest = ServiceTest;

TEST_F(ProgressTest, GivesTheBestSetsOfEachDayOldestFirst) {
    const auto squat = services::create_exercise(db, alice, "Squat").id;
    const auto bench = services::create_exercise(db, alice, "Bench").id;
    const auto later = services::create_workout(db, alice, "2025-02-01", "").id;
    const auto morning = services::create_workout(db, alice, "2025-01-31", "").id;
    const auto evening = services::create_workout(db, alice, "2025-01-31", "").id;
    services::add_set(db, alice, later, squat, 5, 110);
    services::add_set(db, alice, morning, squat, 8, 90);
    services::add_set(db, alice, evening, squat, 3, 102.5);
    services::add_set(db, alice, evening, bench, 12, 200);

    const auto points = services::exercise_progress(db, alice, squat);
    ASSERT_EQ(points.size(), 2u);
    EXPECT_EQ(points[0].date, "2025-01-31");
    EXPECT_DOUBLE_EQ(points[0].max_weight_kg, 102.5);
    EXPECT_EQ(points[0].max_reps, 8);
    EXPECT_EQ(points[1].date, "2025-02-01");
    EXPECT_DOUBLE_EQ(points[1].max_weight_kg, 110);
}

TEST_F(ProgressTest, IsEmptyBeforeAnySets) {
    const auto squat = services::create_exercise(db, alice, "Squat").id;
    EXPECT_TRUE(services::exercise_progress(db, alice, squat).empty());
}

TEST_F(ProgressTest, OtherUsersExercisesAreNotFound) {
    const auto squat = services::create_exercise(db, alice, "Squat").id;
    EXPECT_THROW(services::exercise_progress(db, bob, squat), services::NotFoundError);
    EXPECT_THROW(services::exercise_progress(db, alice, 999), services::NotFoundError);
}

}  // namespace
