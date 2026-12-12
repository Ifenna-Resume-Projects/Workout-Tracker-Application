#include "http/server.h"

#include <nlohmann/json.hpp>

namespace http {

void register_routes(httplib::Server& server) {
    server.Get("/health", [](const httplib::Request&, httplib::Response& res) {
        res.set_content(nlohmann::json{{"status", "ok"}}.dump(), "application/json");
    });
}

}  // namespace http
