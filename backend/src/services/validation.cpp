#include "services/validation.h"

#include <algorithm>

#include "services/errors.h"

namespace services {

namespace {

// Counts characters, not bytes: UTF-8 continuation bytes look like 10xxxxxx.
std::size_t character_count(std::string_view utf8) {
    return static_cast<std::size_t>(
        std::ranges::count_if(utf8, [](char c) { return (c & 0xC0) != 0x80; }));
}

}  // namespace

std::string clean_text(std::string_view field, std::string_view text, std::size_t max_length) {
    constexpr std::string_view kWhitespace = " \t\r\n";
    const auto first = text.find_first_not_of(kWhitespace);
    if (first == std::string_view::npos) return {};
    text = text.substr(first, text.find_last_not_of(kWhitespace) - first + 1);

    if (character_count(text) > max_length) {
        throw ValidationError(std::string(field) + " must be at most " +
                              std::to_string(max_length) + " characters");
    }
    return std::string(text);
}

std::string clean_required_text(std::string_view field, std::string_view text,
                                std::size_t max_length) {
    std::string cleaned = clean_text(field, text, max_length);
    if (cleaned.empty()) throw ValidationError(std::string(field) + " is required");
    return cleaned;
}

}  // namespace services
