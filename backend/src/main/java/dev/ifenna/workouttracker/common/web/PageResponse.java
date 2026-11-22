package dev.ifenna.workouttracker.common.web;

import org.springframework.data.domain.Page;

import java.util.List;

/**
 * Stable JSON shape for paginated results.
 *
 * Why not return Spring's Page<T> directly? Its JSON format is an internal detail
 * that can change between Spring versions (Spring even logs a warning about it).
 * Your API contract should be something YOU control.
 *
 * A Java "record" is an immutable data class: constructor, getters, equals,
 * hashCode and toString are generated. Ideal for DTOs.
 */
public record PageResponse<T>(
        List<T> content,
        int page,
        int size,
        long totalElements,
        int totalPages,
        boolean last
) {
    public static <T> PageResponse<T> from(Page<T> page) {
        return new PageResponse<>(
                page.getContent(),
                page.getNumber(),
                page.getSize(),
                page.getTotalElements(),
                page.getTotalPages(),
                page.isLast());
    }
}