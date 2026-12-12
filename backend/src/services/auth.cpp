#include "services/auth.h"

#include <sodium.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <semaphore>
#include <stdexcept>

#include "services/errors.h"
#include "services/validation.h"

namespace services {

namespace {

using Bytes32 = std::array<unsigned char, 32>;

void require_sodium() {
    static const int result = sodium_init();
    if (result < 0) throw std::runtime_error("libsodium failed to start");
}

// Each hash uses 64 MiB on purpose, so limit how many run at once. Otherwise a burst of
// logins could use up the server's memory.
std::counting_semaphore<2> hashing_slots{2};

class HashingSlot {
  public:
    HashingSlot() { hashing_slots.acquire(); }
    ~HashingSlot() { hashing_slots.release(); }
    HashingSlot(const HashingSlot&) = delete;
    HashingSlot& operator=(const HashingSlot&) = delete;
};

std::string hash_password(std::string_view password) {
    require_sodium();
    const HashingSlot slot;
    std::array<char, crypto_pwhash_STRBYTES> hash{};
    if (crypto_pwhash_str(hash.data(), password.data(), password.size(),
                          crypto_pwhash_OPSLIMIT_INTERACTIVE,
                          crypto_pwhash_MEMLIMIT_INTERACTIVE) != 0) {
        throw std::runtime_error("not enough memory to hash a password");
    }
    return hash.data();
}

bool password_matches(const std::string& hash, std::string_view password) {
    require_sodium();
    const HashingSlot slot;
    return crypto_pwhash_str_verify(hash.c_str(), password.data(), password.size()) == 0;
}

std::string to_hex(const Bytes32& bytes) {
    std::array<char, 2 * std::tuple_size_v<Bytes32> + 1> hex{};
    sodium_bin2hex(hex.data(), hex.size(), bytes.data(), bytes.size());
    return hex.data();
}

std::string random_token() {
    require_sodium();
    Bytes32 bytes;
    randombytes_buf(bytes.data(), bytes.size());
    return to_hex(bytes);
}

// Tokens are long and random, so unlike passwords they only need a fast hash.
std::string hash_token(std::string_view token) {
    require_sodium();
    Bytes32 hash;
    crypto_generichash(hash.data(), hash.size(),
                       reinterpret_cast<const unsigned char*>(token.data()), token.size(), nullptr,
                       0);
    return to_hex(hash);
}

void check_username(std::string_view username) {
    const bool allowed = std::ranges::all_of(username, [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
               c == '_' || c == '-';
    });
    if (!allowed || username.size() < 3 || username.size() > 32) {
        throw ValidationError("username must be 3 to 32 letters, digits, hyphens or underscores");
    }
}

}  // namespace

std::int64_t unix_now() {
    return std::chrono::duration_cast<std::chrono::seconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

db::User create_user(db::Database& db, std::string_view username, std::string_view password) {
    check_username(username);
    const std::size_t length = character_count(password);
    if (length < 8 || length > 128) {
        throw ValidationError("password must be 8 to 128 characters");
    }
    try {
        return db::insert_user(db, username, hash_password(password));
    } catch (const db::Error& e) {
        if (e.is_unique_violation()) throw ConflictError("that username is taken");
        throw;
    }
}

Login log_in(db::Database& db, std::string_view username, std::string_view password,
             std::int64_t now) {
    const auto user = db::find_user(db, username);
    // Check against a dummy hash when there is no such user. Otherwise the faster reply
    // would reveal which usernames exist.
    static const std::string dummy_hash = hash_password("no such user");
    const bool matches = password_matches(user ? user->password_hash : dummy_hash, password);
    if (!user || !matches) throw UnauthorizedError("wrong username or password");

    db::delete_expired_sessions(db, now);
    const std::string token = random_token();
    db::insert_session(db, hash_token(token), user->id, now + kSessionSeconds);
    return {user->username, token};
}

std::int64_t authenticate(db::Database& db, std::string_view token, std::int64_t now) {
    const auto user_id = db::find_session_user(db, hash_token(token), now);
    if (!user_id) throw UnauthorizedError("log in to continue");
    return *user_id;
}

void log_out(db::Database& db, std::string_view token) {
    db::delete_session(db, hash_token(token));
}

}  // namespace services
