#include <signal.h>
#include <unistd.h>

#include <cstdlib>
#include <iostream>
#include <string>
#include <thread>

#include "db/database.h"
#include "http/server.h"

namespace {

std::string env_or(const char* name, const std::string& fallback) {
    const char* value = std::getenv(name);
    return value != nullptr && *value != '\0' ? value : fallback;
}

// Runs the server until it fails or the process gets SIGINT or SIGTERM, then lets the
// requests in progress finish. Returns false if it could not listen.
bool listen_until_signalled(httplib::Server& server, const std::string& host, int port) {
    // Block the signals here, before any other thread starts, so only sigwait sees them.
    // Stopping the server inside a signal handler would not be safe.
    sigset_t signals;
    sigemptyset(&signals);
    sigaddset(&signals, SIGINT);
    sigaddset(&signals, SIGTERM);
    pthread_sigmask(SIG_BLOCK, &signals, nullptr);

    std::jthread stopper([&] {
        int received = 0;
        sigwait(&signals, &received);
        server.stop();
    });
    const bool listened = server.listen(host, port);
    if (!listened) kill(getpid(), SIGTERM);  // wake the thread so it can be joined
    return listened;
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
        if (!listen_until_signalled(server, host, port)) {
            std::cerr << "Could not listen on " << host << ":" << port << "\n";
            return EXIT_FAILURE;
        }
        return EXIT_SUCCESS;
    } catch (const std::exception& e) {
        std::cerr << "Startup failed: " << e.what() << "\n";
        return EXIT_FAILURE;
    }
}
