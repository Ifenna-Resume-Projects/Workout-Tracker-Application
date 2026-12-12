#include "services/auth.h"

#include <string>

#include "service_test.h"
#include "services/errors.h"

namespace {

using services::UnauthorizedError;
using services::ValidationError;

constexpr const char* kPassword = "correct horse";

class AuthTest : public ServiceTest {
  protected:
    void SetUp() override {
        ServiceTest::SetUp();
        sam = services::create_user(db, "Sam", kPassword).id;
    }

    std::int64_t sam = 0;
};

TEST_F(AuthTest, LogsInAndOut) {
    const auto login = services::log_in(db, "sam", kPassword);  // usernames ignore case
    EXPECT_EQ(login.username, "Sam");
    EXPECT_EQ(services::authenticate(db, login.token), sam);

    services::log_out(db, login.token);
    EXPECT_THROW(services::authenticate(db, login.token), UnauthorizedError);
}

TEST_F(AuthTest, LoggingOutLeavesOtherSessionsAlone) {
    const auto phone = services::log_in(db, "sam", kPassword);
    const auto laptop = services::log_in(db, "sam", kPassword);
    EXPECT_NE(phone.token, laptop.token);
    services::log_out(db, phone.token);
    EXPECT_EQ(services::authenticate(db, laptop.token), sam);
}

TEST_F(AuthTest, RejectsWrongCredentials) {
    EXPECT_THROW(services::log_in(db, "sam", "wrong password"), UnauthorizedError);
    EXPECT_THROW(services::log_in(db, "nobody", kPassword), UnauthorizedError);
    EXPECT_THROW(services::log_in(db, "alice", ""), UnauthorizedError);  // has no usable hash
    EXPECT_THROW(services::authenticate(db, ""), UnauthorizedError);
    EXPECT_THROW(services::authenticate(db, "made-up"), UnauthorizedError);
}

TEST_F(AuthTest, SessionsExpire) {
    const std::int64_t start = 1'000'000;
    const auto login = services::log_in(db, "sam", kPassword, start);
    const std::int64_t end = start + services::kSessionSeconds;
    EXPECT_EQ(services::authenticate(db, login.token, end - 1), sam);
    EXPECT_THROW(services::authenticate(db, login.token, end), UnauthorizedError);

    services::log_in(db, "sam", kPassword, end);  // also clears expired sessions
    auto row = db.prepare("SELECT count(*) FROM sessions");
    row.step();
    EXPECT_EQ(row.integer(0), 1);
}

TEST_F(AuthTest, StoresNeitherPasswordNorToken) {
    const auto login = services::log_in(db, "sam", kPassword);
    auto user = db.prepare("SELECT password_hash FROM users WHERE id = ?", sam);
    ASSERT_TRUE(user.step());
    EXPECT_TRUE(user.text(0).starts_with("$argon2id$"));

    auto session = db.prepare("SELECT token_hash FROM sessions");
    ASSERT_TRUE(session.step());
    EXPECT_NE(session.text(0), login.token);
}

TEST_F(AuthTest, ChecksNewAccounts) {
    EXPECT_THROW(services::create_user(db, "SAM", kPassword), services::ConflictError);
    for (const char* name : {"", "ab", "has space", "emoji\xF0\x9F\x92\xAA", "<script>"}) {
        EXPECT_THROW(services::create_user(db, name, kPassword), ValidationError) << name;
    }
    EXPECT_THROW(services::create_user(db, std::string(33, 'a'), kPassword), ValidationError);
    EXPECT_THROW(services::create_user(db, "newuser", "7 chars"), ValidationError);
    EXPECT_THROW(services::create_user(db, "newuser", std::string(129, 'x')), ValidationError);
}

}  // namespace
