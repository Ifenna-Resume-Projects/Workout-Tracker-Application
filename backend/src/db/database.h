#pragma once

#include <sqlite3.h>

#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>

namespace db {

// Any failure reported by SQLite.
class Error : public std::runtime_error {
  public:
    Error(int code, const std::string& message) : std::runtime_error(message), code_(code) {}

    bool is_unique_violation() const { return code_ == SQLITE_CONSTRAINT_UNIQUE; }

  private:
    int code_;
};

// A prepared statement. Finalized when it goes out of scope.
class Statement {
  public:
    // Moves to the next row. Returns false when there are no more.
    bool step();

    // Values from the current row. Columns count from 0.
    std::int64_t integer(int column) const;
    double real(int column) const;
    std::string text(int column) const;
    bool is_null(int column) const;

  private:
    friend class Database;

    struct Finalizer {
        void operator()(sqlite3_stmt* stmt) const { sqlite3_finalize(stmt); }
    };

    Statement(sqlite3* db, std::string_view sql);

    void bind(int index, std::int64_t value);
    void bind(int index, double value);
    void bind(int index, std::string_view value);
    void check(int result) const;

    std::unique_ptr<sqlite3_stmt, Finalizer> stmt_;
};

// A connection to a SQLite database. Closed when it goes out of scope.
//
// A connection must not be shared between threads. Opening one is cheap, so each
// request opens its own.
class Database {
  public:
    explicit Database(const std::string& path);

    // Creates any missing tables. Call once at startup.
    void apply_schema();

    // Prepares a statement and binds one argument to each `?` in it, in order.
    // Values are always bound, never pasted into the SQL, which rules out injection.
    template <typename... Args>
    Statement prepare(std::string_view sql, const Args&... args) {
        Statement statement(db_.get(), sql);
        [[maybe_unused]] int index = 0;
        (statement.bind(++index, args), ...);
        return statement;
    }

  private:
    struct Closer {
        // close_v2 waits for open statements, so destruction order doesn't matter.
        void operator()(sqlite3* db) const { sqlite3_close_v2(db); }
    };

    void execute(const char* sql);

    std::unique_ptr<sqlite3, Closer> db_;
};

}  // namespace db
