#pragma once

#include <httplib.h>

namespace http {

// Adds every route to the server. The caller decides where it listens.
void register_routes(httplib::Server& server);

}  // namespace http
