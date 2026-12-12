#include "db/database.h"

#include "schema.h"

namespace db {

namespace {

[[noreturn]] void throw_error(sqlite3* db) {
    throw Error(sqlite3_extended_errcode(db), sqlite3_errmsg(db));
}

}  // namespace

Statement::Statement(sqlite3* db, std::string_view sql) {
    sqlite3_stmt* stmt = nullptr;
    if (sqlite3_prepare_v2(db, sql.data(), static_cast<int>(sql.size()), &stmt, nullptr) !=
        SQLITE_OK) {
        throw_error(db);
    }
    stmt_.reset(stmt);
}

void Statement::check(int result) const {
    if (result != SQLITE_OK) throw_error(sqlite3_db_handle(stmt_.get()));
}

void Statement::bind(int index, std::int64_t value) {
    check(sqlite3_bind_int64(stmt_.get(), index, value));
}

void Statement::bind(int index, double value) {
    check(sqlite3_bind_double(stmt_.get(), index, value));
}

void Statement::bind(int index, std::string_view value) {
    // SQLITE_TRANSIENT makes SQLite copy the text, so it can't dangle.
    check(sqlite3_bind_text64(stmt_.get(), index, value.data(), value.size(), SQLITE_TRANSIENT,
                              SQLITE_UTF8));
}

bool Statement::step() {
    switch (sqlite3_step(stmt_.get())) {
        case SQLITE_ROW:
            return true;
        case SQLITE_DONE:
            return false;
        default:
            throw_error(sqlite3_db_handle(stmt_.get()));
    }
}

std::int64_t Statement::integer(int column) const {
    return sqlite3_column_int64(stmt_.get(), column);
}

double Statement::real(int column) const { return sqlite3_column_double(stmt_.get(), column); }

std::string Statement::text(int column) const {
    const auto* data = reinterpret_cast<const char*>(sqlite3_column_text(stmt_.get(), column));
    if (data == nullptr) return {};
    return {data, static_cast<std::size_t>(sqlite3_column_bytes(stmt_.get(), column))};
}

bool Statement::is_null(int column) const {
    return sqlite3_column_type(stmt_.get(), column) == SQLITE_NULL;
}

Database::Database(const std::string& path) {
    sqlite3* db = nullptr;
    const int result = sqlite3_open(path.c_str(), &db);
    db_.reset(db);  // SQLite returns a handle to close even when opening fails
    if (result != SQLITE_OK) {
        throw Error(result, "cannot open database " + path + ": " + sqlite3_errstr(result));
    }

    sqlite3_busy_timeout(db, 5000);  // wait for another writer instead of failing at once
    execute("PRAGMA foreign_keys = ON");
}

void Database::apply_schema() {
    execute("PRAGMA journal_mode = WAL");  // lets reads continue during a write
    execute(kSchemaSql);
}

void Database::execute(const char* sql) {
    if (sqlite3_exec(db_.get(), sql, nullptr, nullptr, nullptr) != SQLITE_OK) {
        throw_error(db_.get());
    }
}

}  // namespace db
