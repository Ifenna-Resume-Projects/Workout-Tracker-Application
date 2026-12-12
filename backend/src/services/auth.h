#pragma once

#include <cstdint>
#include <string>
#include <string_view>

#include "db/users.h"

namespace services {

inline constexpr std::int64_t kSessionSeconds = 30 * 24 * 60 * 60;  // 30 days

std::int64_t unix_now();

db::User create_user(db::Database& db, std::string_view username, std::string_view password);

struct Login {
    std::string username;
    std::string token;  // secret: give it to the client and never store it
};

// Starts a session. Throws UnauthorizedError if the username or password is wrong.
Login log_in(db::Database& db, std::string_view username, std::string_view password,
             std::int64_t now = unix_now());

// The user who owns the session. Throws UnauthorizedError if it is unknown or expired.
std::int64_t authenticate(db::Database& db, std::string_view token, std::int64_t now = unix_now());

void log_out(db::Database& db, std::string_view token);

}  // namespace services
