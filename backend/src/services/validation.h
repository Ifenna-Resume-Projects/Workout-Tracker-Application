#pragma once

#include <cstddef>
#include <string>
#include <string_view>

namespace services {

// The length of UTF-8 text in characters, not bytes.
std::size_t character_count(std::string_view utf8);

// Returns the text without surrounding whitespace. Throws ValidationError if it is
// longer than max_length characters. `field` names the value in the message.
std::string clean_text(std::string_view field, std::string_view text, std::size_t max_length);

// As above, but also rejects blank text.
std::string clean_required_text(std::string_view field, std::string_view text,
                                std::size_t max_length);

}  // namespace services
