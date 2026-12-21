package dev.ifenna.workouttracker.domain.common;

/** Helpers for user-entered text. */
public final class Text {

    private Text() {}

    /** Length as people count it: code points, so an emoji is one character, not two. */
    public static int length(String text) {
        return text.codePointCount(0, text.length());
    }
}
