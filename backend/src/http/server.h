#pragma once

#include <httplib.h>

#include <string>

namespace http {

struct Config {
    std::string database_path;    // the schema must already be applied
    std::string frontend_path;    // the folder holding index.html; empty to serve only the API
    bool secure_cookies = false;  // turn on when the site is served over HTTPS
};

// Adds every route to the server. The caller decides where it listens.
void register_routes(httplib::Server& server, const Config& config);

}  // namespace http
