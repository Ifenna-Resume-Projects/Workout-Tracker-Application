#include <cstdlib>
#include <iostream>
#include <string>

#include "db/database.h"
#include "http/server.h"

namespace {

std::string env_or(const char* name, const std::string& fallback) {
    const char* value = std::getenv(name);
    return value != nullptr && *value != '\0' ? value : fallback;
}

}  // namespace

int main() {
    try {
        const std::string host = env_or("HOST", "127.0.0.1");
        const int port = std::stoi(env_or("PORT", "8080"));
        const std::string database_path = env_or("DATABASE_PATH", "workout-tracker.db");

        db::Database(database_path).apply_schema();

        httplib::Server server;
        http::register_routes(server, {.database_path = database_path,
                                       .frontend_path = env_or("FRONTEND_PATH", "frontend"),
                                       .secure_cookies = env_or("SECURE_COOKIES", "0") == "1"});

        std::cout << "Listening on http://" << host << ":" << port << std::endl;
        if (!server.listen(host, port)) {
            std::cerr << "Could not listen on " << host << ":" << port << "\n";
            return EXIT_FAILURE;
        }
        return EXIT_SUCCESS;
    } catch (const std::exception& e) {
        std::cerr << "Startup failed: " << e.what() << "\n";
        return EXIT_FAILURE;
    }
}
