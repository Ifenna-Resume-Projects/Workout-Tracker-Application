#include <gtest/gtest.h>
#include <stdlib.h>

#include <filesystem>
#include <nlohmann/json.hpp>
#include <string>
#include <thread>

#include "db/database.h"
#include "http/server.h"

namespace {

using nlohmann::json;

// Runs the real server on a free port, with its own database file, for one test.
class HttpTest : public ::testing::Test {
  protected:
    void SetUp() override {
        std::string pattern = (std::filesystem::temp_directory_path() / "workout-XXXXXX").string();
        ASSERT_NE(mkdtemp(pattern.data()), nullptr);
        directory_ = pattern;
        const std::string database_path = directory_ / "test.db";
        db::Database(database_path).apply_schema();

        http::register_routes(server_, {.database_path = database_path});
        port_ = server_.bind_to_any_port("127.0.0.1");
        ASSERT_GT(port_, 0);
        thread_ = std::thread([this] { server_.listen_after_bind(); });
        server_.wait_until_ready();
    }

    void TearDown() override {
        server_.stop();
        if (thread_.joinable()) thread_.join();
        std::filesystem::remove_all(directory_);
    }

    httplib::Client client() const { return httplib::Client("127.0.0.1", port_); }

    httplib::Result post(const std::string& path, const std::string& body) const {
        return client().Post(path, body, "application/json");
    }

  private:
    std::filesystem::path directory_;
    httplib::Server server_;
    std::thread thread_;
    int port_ = 0;
};

TEST_F(HttpTest, HealthReportsOk) {
    const auto res = client().Get("/health");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 200);
    EXPECT_EQ(json::parse(res->body), (json{{"status", "ok"}}));
}

TEST_F(HttpTest, UnknownPathIsAJsonError) {
    const auto res = client().Get("/nope");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 404);
    EXPECT_TRUE(json::parse(res->body).contains("error"));
}

TEST_F(HttpTest, CreatesAndListsExercises) {
    const auto created = post("/exercises", R"({"name": "Squat"})");
    ASSERT_TRUE(created);
    EXPECT_EQ(created->status, 201);
    const json exercise = json::parse(created->body);
    EXPECT_EQ(exercise["name"], "Squat");

    const auto listed = client().Get("/exercises");
    ASSERT_TRUE(listed);
    EXPECT_EQ(listed->status, 200);
    EXPECT_EQ(json::parse(listed->body), json::array({exercise}));
}

TEST_F(HttpTest, DuplicateExerciseIsAConflict) {
    post("/exercises", R"({"name": "Squat"})");
    const auto res = post("/exercises", R"({"name": "squat"})");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 409);
}

TEST_F(HttpTest, BadBodiesAreRejected) {
    for (const char* body :
         {"", "{", "[]", "{}", R"({"name": 5})", R"({"name": " "})", "{\"name\": \"\xFF\"}"}) {
        const auto res = post("/exercises", body);
        ASSERT_TRUE(res);
        EXPECT_EQ(res->status, 400) << body;
    }
}

TEST_F(HttpTest, OnlyJsonContentIsAccepted) {
    const auto res = client().Post("/exercises", R"({"name": "Squat"})", "text/plain");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 400);
}

TEST_F(HttpTest, LargeBodiesAreRejected) {
    const auto res = post("/exercises", std::string(100 * 1024, ' '));
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 413);
}

}  // namespace
