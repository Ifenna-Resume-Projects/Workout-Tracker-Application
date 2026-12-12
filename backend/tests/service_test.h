#pragma once

#include <gtest/gtest.h>

#include <cstdint>
#include <string_view>

#include "db/database.h"

// A fresh in-memory database with two users, so tests can check that neither sees the
// other's data.
class ServiceTest : public ::testing::Test {
  protected:
    void SetUp() override {
        db.apply_schema();
        alice = add_user("alice");
        bob = add_user("bob");
    }

    std::int64_t add_user(std::string_view username) {
        auto row = db.prepare(
            "INSERT INTO users (username, password_hash) VALUES (?, '') RETURNING id", username);
        row.step();
        return row.integer(0);
    }

    db::Database db{":memory:"};
    std::int64_t alice = 0;
    std::int64_t bob = 0;
};
