package dev.ifenna.workouttracker.domain.exercise;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum Equipment implements WireName {
    NONE, BARBELL, DUMBBELL, KETTLEBELL, MACHINE, CABLE, PLATE, BAND, OTHER;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
