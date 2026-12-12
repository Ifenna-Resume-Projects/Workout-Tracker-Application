#include "db/database.h"

#include <gtest/gtest.h>

#include <memory>

namespace {

class DatabaseTest : public ::testing::Test {
  protected:
    void SetUp() override { db.apply_schema(); }

    db::Database db{":memory:"};
};

TEST_F(DatabaseTest, SchemaCanBeAppliedTwice) { EXPECT_NO_THROW(db.apply_schema()); }

TEST_F(DatabaseTest, RoundTripsBoundValues) {
    const std::string text = "it's ?1 \"quoted\" \xC3\xA9";
    auto row = db.prepare("SELECT ?, ?, ?", std::int64_t{1} << 40, 82.5, text);
    ASSERT_TRUE(row.step());
    EXPECT_EQ(row.integer(0), std::int64_t{1} << 40);
    EXPECT_DOUBLE_EQ(row.real(1), 82.5);
    EXPECT_EQ(row.text(2), text);
    EXPECT_FALSE(row.step());
}

TEST_F(DatabaseTest, BadSqlThrows) { EXPECT_THROW(db.prepare("SELECT * FROM missing"), db::Error); }

TEST_F(DatabaseTest, OpeningABadPathThrows) {
    EXPECT_THROW(db::Database("/no/such/dir/app.db"), db::Error);
}

TEST_F(DatabaseTest, ReportsUniqueViolations) {
    const auto insert = [this](const char* username) {
        db.prepare("INSERT INTO users (username, password_hash) VALUES (?, 'x')", username).step();
    };
    insert("sam");
    try {
        insert("SAM");  // usernames ignore case
        FAIL() << "expected a unique violation";
    } catch (const db::Error& e) {
        EXPECT_TRUE(e.is_unique_violation());
    }
}

TEST_F(DatabaseTest, EnforcesForeignKeys) {
    auto insert = db.prepare("INSERT INTO exercises (user_id, name) VALUES (99, 'Squat')");
    EXPECT_THROW(insert.step(), db::Error);
}

TEST_F(DatabaseTest, StatementMayOutliveItsDatabase) {
    auto other = std::make_unique<db::Database>(":memory:");
    auto row = other->prepare("SELECT 7");
    other.reset();
    ASSERT_TRUE(row.step());
    EXPECT_EQ(row.integer(0), 7);
}

}  // namespace
