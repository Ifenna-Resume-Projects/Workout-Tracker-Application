package dev.ifenna.workouttracker.adapter.json;

import dev.ifenna.workouttracker.domain.common.Errors;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.common.WireName;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * Reads typed values out of a JSON tree, collecting a JSON Pointer path for every problem
 * instead of stopping at the first. Missing and null both mean "no value".
 */
public final class JsonReader {

    private final Errors errors = new Errors();

    public List<ValidationError> errors() {
        return errors.list();
    }

    public boolean ok() {
        return errors.isEmpty();
    }

    public void error(String path, String message) {
        errors.add(path, message);
    }

    /** Reports fields the schema doesn't have. A typo should fail loudly, not be ignored. */
    public void onlyFields(JsonNode object, String path, Set<String> allowed) {
        for (String name : object.propertyNames()) {
            if (!allowed.contains(name)) {
                errors.add(path + "/" + name, "is not a known field");
            }
        }
    }

    public boolean isObject(JsonNode node, String path) {
        if (node == null || !node.isObject()) {
            errors.add(path.isEmpty() ? "/" : path, "must be an object");
            return false;
        }
        return true;
    }

    public String string(JsonNode object, String path, String field, boolean required) {
        JsonNode node = object.get(field);
        if (absent(node)) {
            if (required) {
                errors.add(path + "/" + field, "is required");
            }
            return null;
        }
        if (!node.isString()) {
            errors.add(path + "/" + field, "must be a string");
            return null;
        }
        return node.stringValue();
    }

    public Integer integer(JsonNode object, String path, String field, boolean required) {
        JsonNode node = object.get(field);
        if (absent(node)) {
            if (required) {
                errors.add(path + "/" + field, "is required");
            }
            return null;
        }
        if (!node.isIntegralNumber() || !node.canConvertToInt()) {
            errors.add(path + "/" + field, "must be a whole number");
            return null;
        }
        return node.intValue();
    }

    public BigDecimal decimal(JsonNode object, String path, String field) {
        JsonNode node = object.get(field);
        if (absent(node)) {
            return null;
        }
        if (!node.isNumber()) {
            errors.add(path + "/" + field, "must be a number");
            return null;
        }
        return node.decimalValue();
    }

    public UUID uuid(JsonNode object, String path, String field, boolean required) {
        String text = string(object, path, field, required);
        if (text == null) {
            return null;
        }
        try {
            UUID id = UUID.fromString(text);
            if (!id.toString().equals(text.toLowerCase(java.util.Locale.ROOT))) {
                throw new IllegalArgumentException();
            }
            return id;
        } catch (IllegalArgumentException e) {
            errors.add(path + "/" + field, "must be a UUID");
            return null;
        }
    }

    public Instant instant(JsonNode object, String path, String field) {
        String text = string(object, path, field, true);
        if (text == null) {
            return null;
        }
        try {
            return OffsetDateTime.parse(text).toInstant();
        } catch (DateTimeParseException e) {
            errors.add(path + "/" + field, "must be a date-time with an offset, such as 2026-12-20T18:00:00+00:00");
            return null;
        }
    }

    public <E extends Enum<E> & WireName> E choice(JsonNode object, String path, String field, Class<E> type) {
        String text = string(object, path, field, true);
        if (text == null) {
            return null;
        }
        return WireName.parse(type, text).orElseGet(() -> {
            List<String> names = new ArrayList<>();
            for (E value : type.getEnumConstants()) {
                names.add(value.wireName());
            }
            errors.add(path + "/" + field, "must be one of " + String.join(", ", names));
            return null;
        });
    }

    /** The array's elements, or an empty list (with an error) if it isn't one. */
    public List<JsonNode> array(JsonNode object, String path, String field) {
        JsonNode node = object.get(field);
        if (node == null || !node.isArray()) {
            errors.add(path + "/" + field, "must be an array");
            return List.of();
        }
        List<JsonNode> items = new ArrayList<>(node.size());
        Iterator<JsonNode> it = node.values().iterator();
        while (it.hasNext()) {
            items.add(it.next());
        }
        return items;
    }

    private static boolean absent(JsonNode node) {
        return node == null || node.isNull() || node.isMissingNode();
    }
}
