#pragma once

#include <httplib.h>

#include <cstdint>
#include <nlohmann/json.hpp>
#include <string>

namespace http {

// Reads the request body as a JSON object, or throws ValidationError.
nlohmann::json read_json(const httplib::Request& req);

// Each reads one field of a JSON object, or throws ValidationError if it is missing or
// has the wrong type.
std::string string_field(const nlohmann::json& body, const char* name);
std::int64_t integer_field(const nlohmann::json& body, const char* name);
double number_field(const nlohmann::json& body, const char* name);

void send_json(httplib::Response& res, int status, const nlohmann::json& body);

}  // namespace http
