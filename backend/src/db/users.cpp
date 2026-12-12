#include "db/users.h"

namespace db {

User insert_user(Database& db, std::string_view username, std::string_view password_hash) {
    auto row = db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?) RETURNING id",
                          username, password_hash);
    row.step();
    return {row.integer(0), std::string(username), std::string(password_hash)};
}

std::optional<User> find_user(Database& db, std::string_view username) {
    auto row =
        db.prepare("SELECT id, username, password_hash FROM users WHERE username = ?", username);
    if (!row.step()) return std::nullopt;
    return User{row.integer(0), row.text(1), row.text(2)};
}

void insert_session(Database& db, std::string_view token_hash, std::int64_t user_id,
                    std::int64_t expires_at) {
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
               token_hash, user_id, expires_at)
        .step();
}

std::optional<std::int64_t> find_session_user(Database& db, std::string_view token_hash,
                                              std::int64_t now) {
    auto row = db.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?",
                          token_hash, now);
    if (!row.step()) return std::nullopt;
    return row.integer(0);
}

void delete_session(Database& db, std::string_view token_hash) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?", token_hash).step();
}

void delete_expired_sessions(Database& db, std::int64_t now) {
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?", now).step();
}

}  // namespace db
