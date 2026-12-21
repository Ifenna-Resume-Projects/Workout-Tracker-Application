package dev.ifenna.workouttracker.domain.exercise;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum Muscle implements WireName {
    CHEST, UPPER_BACK, LATS, LOWER_BACK, SHOULDERS, BICEPS, TRICEPS, FOREARMS, ABDOMINALS,
    QUADRICEPS, HAMSTRINGS, GLUTES, CALVES, FULL_BODY, CARDIO, OTHER;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
