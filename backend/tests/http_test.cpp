#include <gtest/gtest.h>
#include <stdlib.h>

#include <filesystem>
#include <fstream>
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

        const std::string frontend = directory_ / "frontend";
        std::filesystem::create_directories(frontend + "/dist");
        std::ofstream(frontend + "/index.html") << "<h1>Hi</h1>";
        std::ofstream(frontend + "/tsconfig.json") << "{}";
        std::ofstream(frontend + "/dist/main.js") << "run();";

        http::register_routes(server_, {.database_path = database_path, .frontend_path = frontend});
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

    // Sends the session cookie once log_in() has been called.
    httplib::Client client() const {
        httplib::Client client("127.0.0.1", port_);
        if (!cookie_.empty()) client.set_default_headers({{"Cookie", cookie_}});
        return client;
    }

    void log_in(const std::string& username) {
        const std::string body = json{{"username", username}, {"password", "password123"}}.dump();
        ASSERT_EQ(post("/users", body)->status, 201);
        const auto res = post("/sessions", body);
        ASSERT_EQ(res->status, 201);
        const std::string cookie = res->get_header_value("Set-Cookie");
        cookie_ = "theme=dark; " + cookie.substr(0, cookie.find(';'));
    }

    httplib::Result post(const std::string& path, const std::string& body) const {
        return client().Post(path, body, "application/json");
    }

  private:
    std::string cookie_;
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

TEST_F(HttpTest, ServesOnlyThePublicFrontendFiles) {
    const auto page = client().Get("/");
    ASSERT_TRUE(page);
    EXPECT_EQ(page->status, 200);
    EXPECT_EQ(page->body, "<h1>Hi</h1>");
    EXPECT_TRUE(page->has_header("Content-Security-Policy"));
    EXPECT_EQ(client().Get("/dist/main.js")->status, 200);

    EXPECT_EQ(client().Get("/tsconfig.json")->status, 404);
    EXPECT_EQ(client().Get("/dist/../tsconfig.json")->status, 404);
    EXPECT_EQ(client().Get("/dist/%2e%2e/tsconfig.json")->status, 404);
}

TEST_F(HttpTest, CreatesAndListsExercises) {
    log_in("sam");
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
    log_in("sam");
    post("/exercises", R"({"name": "Squat"})");
    const auto res = post("/exercises", R"({"name": "squat"})");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 409);
}

TEST_F(HttpTest, BadBodiesAreRejected) {
    log_in("sam");
    for (const char* body :
         {"", "{", "[]", "{}", R"({"name": 5})", R"({"name": " "})", "{\"name\": \"\xFF\"}"}) {
        const auto res = post("/exercises", body);
        ASSERT_TRUE(res);
        EXPECT_EQ(res->status, 400) << body;
    }
}

TEST_F(HttpTest, LogsAWorkout) {
    log_in("sam");
    const json exercise = json::parse(post("/exercises", R"({"name": "Squat"})")->body);
    const auto created = post("/workouts", R"({"performed_on": "2025-01-31"})");
    ASSERT_EQ(created->status, 201);
    json workout = json::parse(created->body);
    EXPECT_EQ(workout["sets"], json::array());

    const std::string path = "/workouts/" + workout["id"].dump() + "/sets";
    const json body = {{"exercise_id", exercise["id"]}, {"reps", 5}, {"weight_kg", 82.5}};
    const auto added = post(path, body.dump());
    ASSERT_EQ(added->status, 201);

    workout["sets"].push_back(json::parse(added->body));
    EXPECT_EQ(workout["sets"][0]["weight_kg"], 82.5);
    EXPECT_EQ(json::parse(client().Get("/workouts")->body), json::array({workout}));

    const auto progress = client().Get("/exercises/" + exercise["id"].dump() + "/progress");
    EXPECT_EQ(json::parse(progress->body),
              json::parse(R"([{"date": "2025-01-31", "max_weight_kg": 82.5, "max_reps": 5}])"));
}

TEST_F(HttpTest, SetFieldsMustHaveTheRightType) {
    log_in("sam");
    post("/exercises", R"({"name": "Squat"})");
    post("/workouts", R"({"performed_on": "2025-01-31"})");
    for (const char* body :
         {R"({"exercise_id": 1, "reps": 5})", R"({"exercise_id": 1, "reps": 5.5, "weight_kg": 10})",
          R"({"exercise_id": 1, "reps": "5", "weight_kg": 10})",
          R"({"exercise_id": 1, "reps": 5, "weight_kg": null})"}) {
        EXPECT_EQ(post("/workouts/1/sets", body)->status, 400) << body;
    }
}

TEST_F(HttpTest, BadWorkoutIdsAreNotFound) {
    log_in("sam");
    const char* body = R"({"exercise_id": 1, "reps": 5, "weight_kg": 10})";
    for (const char* id : {"7", "-1", "abc", "1x", "99999999999999999999"}) {
        EXPECT_EQ(post(std::string("/workouts/") + id + "/sets", body)->status, 404) << id;
    }
}

TEST_F(HttpTest, OnlyJsonContentIsAccepted) {
    log_in("sam");
    const auto res = client().Post("/exercises", R"({"name": "Squat"})", "text/plain");
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 400);
}

TEST_F(HttpTest, DataRoutesNeedALogin) {
    EXPECT_EQ(client().Get("/exercises")->status, 401);
    EXPECT_EQ(client().Get("/exercises/1/progress")->status, 401);
    EXPECT_EQ(client().Get("/workouts")->status, 401);
    EXPECT_EQ(post("/exercises", "{}")->status, 401);
    EXPECT_EQ(post("/workouts", "{}")->status, 401);
    EXPECT_EQ(post("/workouts/1/sets", "{}")->status, 401);
}

TEST_F(HttpTest, SessionCookieIsProtected) {
    const char* body = R"({"username": "sam", "password": "password123"})";
    const auto created = post("/users", body);
    EXPECT_FALSE(json::parse(created->body).contains("password_hash"));

    const auto res = post("/sessions", body);
    const std::string cookie = res->get_header_value("Set-Cookie");
    EXPECT_NE(cookie.find("HttpOnly"), std::string::npos);
    EXPECT_NE(cookie.find("SameSite=Strict"), std::string::npos);
    EXPECT_EQ(post("/sessions", R"({"username": "sam", "password": "nope"})")->status, 401);
}

TEST_F(HttpTest, LoggingOutEndsTheSession) {
    log_in("sam");
    EXPECT_EQ(client().Get("/exercises")->status, 200);
    EXPECT_EQ(client().Delete("/sessions")->status, 204);
    EXPECT_EQ(client().Get("/exercises")->status, 401);  // even if the cookie is replayed
}

TEST_F(HttpTest, UsersSeeOnlyTheirOwnData) {
    log_in("sam");
    post("/exercises", R"({"name": "Squat"})");
    log_in("alex");
    EXPECT_EQ(json::parse(client().Get("/exercises")->body), json::array());
}

TEST_F(HttpTest, LargeBodiesAreRejected) {
    const auto res = post("/exercises", std::string(100 * 1024, ' '));
    ASSERT_TRUE(res);
    EXPECT_EQ(res->status, 413);
}

}  // namespace
