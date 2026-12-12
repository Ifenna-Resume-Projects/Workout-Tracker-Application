#include "services/workouts.h"

#include <cmath>
#include <string>

#include "service_test.h"
#include "services/errors.h"
#include "services/exercises.h"

namespace {

using services::NotFoundError;
using services::ValidationError;

class WorkoutsTest : public ServiceTest {
  protected:
    void SetUp() override {
        ServiceTest::SetUp();
        squat = services::create_exercise(db, alice, "Squat").id;
        workout = services::create_workout(db, alice, "2025-01-31", "").id;
    }

    std::int64_t squat = 0;
    std::int64_t workout = 0;
};

TEST_F(WorkoutsTest, ListsNewestFirstWithSetsInOrder) {
    const auto newer = services::create_workout(db, alice, "2025-02-03", " felt good ").id;
    const auto older = services::create_workout(db, alice, "2024-12-25", "").id;
    services::add_set(db, alice, workout, squat, 5, 100);
    services::add_set(db, alice, workout, squat, 3, 102.5);

    const auto workouts = services::list_workouts(db, alice);
    ASSERT_EQ(workouts.size(), 3u);
    EXPECT_EQ(workouts[0].id, newer);
    EXPECT_EQ(workouts[0].notes, "felt good");
    EXPECT_TRUE(workouts[0].sets.empty());
    EXPECT_EQ(workouts[1].id, workout);
    ASSERT_EQ(workouts[1].sets.size(), 2u);
    EXPECT_EQ(workouts[1].sets[0].reps, 5);
    EXPECT_EQ(workouts[1].sets[1].reps, 3);
    EXPECT_DOUBLE_EQ(workouts[1].sets[1].weight_kg, 102.5);
    EXPECT_EQ(workouts[2].id, older);
}

TEST_F(WorkoutsTest, AcceptsLeapDays) {
    EXPECT_NO_THROW(services::create_workout(db, alice, "2024-02-29", ""));
}

TEST_F(WorkoutsTest, RejectsBadDates) {
    for (const char* date : {"", "today", "2025-1-31", "2025-02-29", "2025-13-01", "2025-00-10",
                             "2025-01-00", "2025/01/31", "2025-01-31T10:00", "20x5-01-31"}) {
        EXPECT_THROW(services::create_workout(db, alice, date, ""), ValidationError) << date;
    }
}

TEST_F(WorkoutsTest, RejectsLongNotes) {
    EXPECT_THROW(services::create_workout(db, alice, "2025-01-31", std::string(1001, 'x')),
                 ValidationError);
}

TEST_F(WorkoutsTest, ChecksRepsAndWeight) {
    EXPECT_NO_THROW(services::add_set(db, alice, workout, squat, 1, 0));
    EXPECT_NO_THROW(services::add_set(db, alice, workout, squat, 1000, 1000));
    EXPECT_THROW(services::add_set(db, alice, workout, squat, 0, 50), ValidationError);
    EXPECT_THROW(services::add_set(db, alice, workout, squat, 1001, 50), ValidationError);
    EXPECT_THROW(services::add_set(db, alice, workout, squat, 5, -1), ValidationError);
    EXPECT_THROW(services::add_set(db, alice, workout, squat, 5, 1000.5), ValidationError);
    EXPECT_THROW(services::add_set(db, alice, workout, squat, 5, std::nan("")), ValidationError);
}

TEST_F(WorkoutsTest, SetsNeedAnExistingWorkoutAndExercise) {
    EXPECT_THROW(services::add_set(db, alice, 999, squat, 5, 50), NotFoundError);
    EXPECT_THROW(services::add_set(db, alice, workout, 999, 5, 50), ValidationError);
}

TEST_F(WorkoutsTest, UsersCannotTouchEachOthersData) {
    EXPECT_TRUE(services::list_workouts(db, bob).empty());

    const auto curl = services::create_exercise(db, bob, "Curl").id;
    EXPECT_THROW(services::add_set(db, bob, workout, curl, 5, 50), NotFoundError);

    const auto bobs_workout = services::create_workout(db, bob, "2025-01-31", "").id;
    EXPECT_THROW(services::add_set(db, bob, bobs_workout, squat, 5, 50), ValidationError);
}

}  // namespace
