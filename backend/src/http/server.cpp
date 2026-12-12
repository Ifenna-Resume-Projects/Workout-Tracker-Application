#include "http/server.h"

#include <exception>
#include <iostream>

#include "http/json.h"
#include "services/errors.h"
#include "services/exercises.h"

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

// TODO: replace with the logged-in user once sessions exist.
std::int64_t current_user_id(db::Database& db) {
    db.prepare("INSERT OR IGNORE INTO users (id, username, password_hash) VALUES (1, 'demo', '')")
        .step();
    return 1;
}

json to_json(const db::Exercise& exercise) {
    return {{"id", exercise.id}, {"name", exercise.name}};
}

template <typename T>
json to_json(const std::vector<T>& items) {
    json array = json::array();
    for (const auto& item : items) array.push_back(to_json(item));
    return array;
}

}  // namespace

void register_routes(httplib::Server& server, const Config& config) {
    server.set_payload_max_length(64 * 1024);
    server.set_exception_handler(handle_exception);
    server.set_error_handler([](const Request&, Response& res) {
        // Covers errors httplib raises itself, such as an unknown path.
        if (res.body.empty()) send_error(res, res.status, httplib::status_message(res.status));
    });

    server.Get("/health",
               [](const Request&, Response& res) { send_json(res, 200, {{"status", "ok"}}); });

    const std::string database_path = config.database_path;

    server.Get("/exercises", [=](const Request&, Response& res) {
        db::Database db(database_path);
        send_json(res, 200, to_json(services::list_exercises(db, current_user_id(db))));
    });

    server.Post("/exercises", [=](const Request& req, Response& res) {
        db::Database db(database_path);
        const json body = read_json(req);
        const auto exercise =
            services::create_exercise(db, current_user_id(db), string_field(body, "name"));
        send_json(res, 201, to_json(exercise));
    });
}

}  // namespace http
