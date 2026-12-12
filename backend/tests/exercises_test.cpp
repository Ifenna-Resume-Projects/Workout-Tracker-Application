#include "services/exercises.h"

#include <string>

#include "service_test.h"
#include "services/errors.h"

namespace {

using ExercisesTest = ServiceTest;

TEST_F(ExercisesTest, ListsByNameIgnoringCase) {
    services::create_exercise(db, alice, "squat");
    services::create_exercise(db, alice, "Deadlift");
    services::create_exercise(db, alice, "bench press");

    const auto exercises = services::list_exercises(db, alice);
    ASSERT_EQ(exercises.size(), 3u);
    EXPECT_EQ(exercises[0].name, "bench press");
    EXPECT_EQ(exercises[1].name, "Deadlift");
    EXPECT_EQ(exercises[2].name, "squat");
}

TEST_F(ExercisesTest, TrimsTheName) {
    EXPECT_EQ(services::create_exercise(db, alice, "  Squat \n").name, "Squat");
}

TEST_F(ExercisesTest, RejectsBlankNames) {
    EXPECT_THROW(services::create_exercise(db, alice, ""), services::ValidationError);
    EXPECT_THROW(services::create_exercise(db, alice, "  \t"), services::ValidationError);
}

TEST_F(ExercisesTest, LimitsTheNameTo100Characters) {
    std::string name;
    for (int i = 0; i < 100; ++i) name += "\xC3\xA9";  // é: one character, two bytes
    EXPECT_NO_THROW(services::create_exercise(db, alice, name));
    EXPECT_THROW(services::create_exercise(db, alice, name + "x"), services::ValidationError);
}

TEST_F(ExercisesTest, RejectsDuplicatesIgnoringCase) {
    services::create_exercise(db, alice, "Squat");
    EXPECT_THROW(services::create_exercise(db, alice, "SQUAT"), services::ConflictError);
}

TEST_F(ExercisesTest, UsersHaveSeparateExercises) {
    services::create_exercise(db, alice, "Squat");
    EXPECT_TRUE(services::list_exercises(db, bob).empty());
    EXPECT_NO_THROW(services::create_exercise(db, bob, "Squat"));
}

}  // namespace
