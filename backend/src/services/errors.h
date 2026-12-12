#pragma once

#include <stdexcept>

namespace services {

// Problems the caller can fix. The messages are shown to users.
// The HTTP layer turns each type into a status code.

struct ValidationError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

struct UnauthorizedError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

struct NotFoundError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

struct ConflictError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

}  // namespace services
