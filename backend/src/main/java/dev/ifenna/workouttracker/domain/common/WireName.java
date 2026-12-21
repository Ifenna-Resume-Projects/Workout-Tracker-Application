package dev.ifenna.workouttracker.domain.common;

import java.util.Arrays;
import java.util.Optional;

/** Enums whose values travel over the API and into the database as snake_case names. */
public interface WireName {

    String wireName();

    static <E extends Enum<E> & WireName> Optional<E> parse(Class<E> type, String name) {
        return Arrays.stream(type.getEnumConstants()).filter(value -> value.wireName().equals(name)).findFirst();
    }

    /** The snake_case form of an UPPER_SNAKE enum constant. */
    static String of(Enum<?> value) {
        return value.name().toLowerCase(java.util.Locale.ROOT);
    }
}
