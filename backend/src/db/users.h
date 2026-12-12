#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "db/database.h"

namespace db {

struct User {
    std::int64_t id;
    std::string username;
    std::string password_hash;
};

// Throws a unique violation if the username is taken.
User insert_user(Database& db, std::string_view username, std::string_view password_hash);

std::optional<User> find_user(Database& db, std::string_view username);

// Times are Unix times in seconds.
void insert_session(Database& db, std::string_view token_hash, std::int64_t user_id,
                    std::int64_t expires_at);

// The id of the user who owns an unexpired session.
std::optional<std::int64_t> find_session_user(Database& db, std::string_view token_hash,
                                              std::int64_t now);

void delete_session(Database& db, std::string_view token_hash);
void delete_expired_sessions(Database& db, std::int64_t now);

}  // namespace db
