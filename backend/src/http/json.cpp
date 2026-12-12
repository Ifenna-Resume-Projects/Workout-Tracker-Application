#include "http/json.h"

#include "services/errors.h"

namespace http {

using services::ValidationError;

nlohmann::json read_json(const httplib::Request& req) {
    // Browsers can't send this type across sites without asking first, so requiring it
    // also helps against cross-site request forgery.
    if (!req.get_header_value("Content-Type").starts_with("application/json")) {
        throw ValidationError("Content-Type must be application/json");
    }
    auto body = nlohmann::json::parse(req.body, nullptr, /*allow_exceptions=*/false);
    if (!body.is_object()) throw ValidationError("body must be a JSON object");
    return body;
}

std::string string_field(const nlohmann::json& body, const char* name) {
    const auto field = body.find(name);
    if (field == body.end() || !field->is_string()) {
        throw ValidationError(std::string(name) + " must be a string");
    }
    return field->get<std::string>();
}

std::int64_t integer_field(const nlohmann::json& body, const char* name) {
    const auto field = body.find(name);
    if (field == body.end() || !field->is_number_integer()) {
        throw ValidationError(std::string(name) + " must be a whole number");
    }
    return field->get<std::int64_t>();
}

double number_field(const nlohmann::json& body, const char* name) {
    const auto field = body.find(name);
    if (field == body.end() || !field->is_number()) {
        throw ValidationError(std::string(name) + " must be a number");
    }
    return field->get<double>();
}

void send_json(httplib::Response& res, int status, const nlohmann::json& body) {
    res.status = status;
    res.set_content(body.dump(), "application/json");
}

}  // namespace http
