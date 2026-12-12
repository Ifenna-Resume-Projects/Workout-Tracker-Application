#include "http/server.h"

#include <algorithm>
#include <charconv>
#include <exception>
#include <functional>
#include <iostream>
#include <string_view>

#include "http/json.h"
#include "services/auth.h"
#include "services/errors.h"
#include "services/exercises.h"
#include "services/workouts.h"

namespace http {

namespace {

using httplib::Request;
using httplib::Response;
using nlohmann::json;

void send_error(Response& res, int status, const std::string& message) {
    send_json(res, status, {{"error", message}});
}

void handle_exception(const Request& req, Response& res, std::exception_ptr error) {
    try {
        std::rethrow_exception(error);
    } catch (const services::ValidationError& e) {
        send_error(res, 400, e.what());
    } catch (const services::UnauthorizedError& e) {
        send_error(res, 401, e.what());
    } catch (const services::NotFoundError& e) {
        send_error(res, 404, e.what());
    } catch (const services::ConflictError& e) {
        send_error(res, 409, e.what());
    } catch (const std::exception& e) {
        // Log the details, but don't show them to the client.
        std::cerr << req.method << " " << req.path << " failed: " << e.what() << std::endl;
        send_error(res, 500, "something went wrong");
    }
}

// The session token from the request's cookies, or "" if there is none.
std::string session_token(const Request& req) {
    constexpr std::string_view kName = "session=";
    const std::string header = req.get_header_value("Cookie");
    std::string_view cookies = header;
    while (!cookies.empty()) {
        const auto end = std::min(cookies.find(';'), cookies.size());
        const std::string_view cookie = cookies.substr(0, end);
        if (cookie.starts_with(kName)) return std::string(cookie.substr(kName.size()));
        cookies.remove_prefix(std::min(end + 1, cookies.size()));
        while (cookies.starts_with(' ')) cookies.remove_prefix(1);
    }
    return "";
}

void set_session_cookie(Response& res, const std::string& token, std::int64_t max_age,
                        bool secure) {
    // HttpOnly hides the token from scripts. SameSite=Strict stops other sites from making
    // requests as the user.
    res.set_header("Set-Cookie", "session=" + token + "; Path=/; HttpOnly; SameSite=Strict" +
                                     "; Max-Age=" + std::to_string(max_age) +
                                     (secure ? "; Secure" : ""));
}

// A handler for a logged-in user, with a database connection for this request.
using UserHandler =
    std::function<void(db::Database&, std::int64_t user_id, const Request&, Response&)>;

httplib::Server::Handler require_login(const std::string& database_path, UserHandler handler) {
    return [=](const Request& req, Response& res) {
        db::Database db(database_path);
        handler(db, services::authenticate(db, session_token(req)), req, res);
    };
}

json to_json(const db::Exercise& exercise) {
    return {{"id", exercise.id}, {"name", exercise.name}};
}

json to_json(const db::Set& set) {
    return {{"id", set.id},
            {"exercise_id", set.exercise_id},
            {"reps", set.reps},
            {"weight_kg", set.weight_kg}};
}

json to_json(const db::ProgressPoint& point) {
    return {
        {"date", point.date}, {"max_weight_kg", point.max_weight_kg}, {"max_reps", point.max_reps}};
}

json to_json(const db::Workout& workout);

template <typename T>
json to_json(const std::vector<T>& items) {
    json array = json::array();
    for (const auto& item : items) array.push_back(to_json(item));
    return array;
}

json to_json(const db::Workout& workout) {
    return {{"id", workout.id},
            {"performed_on", workout.performed_on},
            {"notes", workout.notes},
            {"sets", to_json(workout.sets)}};
}

// The {id} in a path such as /workouts/{id}/sets.
std::int64_t path_id(const Request& req) {
    const std::string& text = req.path_params.at("id");
    std::int64_t id = 0;
    const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), id);
    if (error != std::errc() || end != text.data() + text.size()) {
        throw services::NotFoundError("not found");
    }
    return id;
}

// Serves only the files the page needs, so sources and node_modules stay private.
void register_frontend(httplib::Server& server, const std::string& path) {
    server.Get("/", [=](const Request&, Response& res) {
        res.set_file_content(path + "/index.html", "text/html; charset=utf-8");
    });
    server.Get("/style.css", [=](const Request&, Response& res) {
        res.set_file_content(path + "/style.css", "text/css; charset=utf-8");
    });
    if (!server.set_mount_point("/dist", path + "/dist")) {
        std::cerr << "No compiled frontend in " << path
                  << "/dist. Run `npm run build` in frontend/." << std::endl;
    }
}

}  // namespace

void register_routes(httplib::Server& server, const Config& config) {
    server.set_payload_max_length(64 * 1024);
    server.set_default_headers({
        {"Cache-Control", "no-cache"},
        {"Content-Security-Policy",
         "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"},
        {"Referrer-Policy", "no-referrer"},
        {"X-Content-Type-Options", "nosniff"},
    });
    server.set_exception_handler(handle_exception);
    server.set_error_handler([](const Request&, Response& res) {
        // Covers errors httplib raises itself, such as an unknown path.
        if (res.body.empty()) send_error(res, res.status, httplib::status_message(res.status));
    });

    server.Get("/health",
               [](const Request&, Response& res) { send_json(res, 200, {{"status", "ok"}}); });

    if (!config.frontend_path.empty()) register_frontend(server, config.frontend_path);

    const std::string database_path = config.database_path;

    const bool secure_cookies = config.secure_cookies;

    server.Post("/users", [=](const Request& req, Response& res) {
        db::Database db(database_path);
        const json body = read_json(req);
        const auto user = services::create_user(db, string_field(body, "username"),
                                                string_field(body, "password"));
        send_json(res, 201, {{"id", user.id}, {"username", user.username}});
    });

    server.Post("/sessions", [=](const Request& req, Response& res) {
        db::Database db(database_path);
        const json body = read_json(req);
        const auto login =
            services::log_in(db, string_field(body, "username"), string_field(body, "password"));
        set_session_cookie(res, login.token, services::kSessionSeconds, secure_cookies);
        send_json(res, 201, {{"username", login.username}});
    });

    server.Delete("/sessions", [=](const Request& req, Response& res) {
        db::Database db(database_path);
        services::log_out(db, session_token(req));
        set_session_cookie(res, "", 0, secure_cookies);
        res.status = 204;
    });

    const auto user_route = [&](UserHandler handler) {
        return require_login(database_path, std::move(handler));
    };

    server.Get("/exercises", user_route([](auto& db, auto user_id, auto&, auto& res) {
                   send_json(res, 200, to_json(services::list_exercises(db, user_id)));
               }));

    server.Post("/exercises", user_route([](auto& db, auto user_id, auto& req, auto& res) {
                    const json body = read_json(req);
                    const auto exercise =
                        services::create_exercise(db, user_id, string_field(body, "name"));
                    send_json(res, 201, to_json(exercise));
                }));

    server.Get(
        "/exercises/:id/progress", user_route([](auto& db, auto user_id, auto& req, auto& res) {
            send_json(res, 200, to_json(services::exercise_progress(db, user_id, path_id(req))));
        }));

    server.Get("/workouts", user_route([](auto& db, auto user_id, auto&, auto& res) {
                   send_json(res, 200, to_json(services::list_workouts(db, user_id)));
               }));

    server.Post("/workouts", user_route([](auto& db, auto user_id, auto& req, auto& res) {
                    const json body = read_json(req);
                    const std::string notes =
                        body.contains("notes") ? string_field(body, "notes") : "";
                    const auto workout = services::create_workout(
                        db, user_id, string_field(body, "performed_on"), notes);
                    send_json(res, 201, to_json(workout));
                }));

    server.Post("/workouts/:id/sets", user_route([](auto& db, auto user_id, auto& req, auto& res) {
                    const json body = read_json(req);
                    const auto set = services::add_set(
                        db, user_id, path_id(req), integer_field(body, "exercise_id"),
                        integer_field(body, "reps"), number_field(body, "weight_kg"));
                    send_json(res, 201, to_json(set));
                }));
}

}  // namespace http
