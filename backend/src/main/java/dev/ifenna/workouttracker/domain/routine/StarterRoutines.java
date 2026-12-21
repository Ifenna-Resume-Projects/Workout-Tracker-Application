package dev.ifenna.workouttracker.domain.routine;

import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The routines every new account starts with: a push/pull/legs split in the style Chris
 * Bumstead has shared publicly (compound lifts first, then machine and cable work, hamstrings
 * before squats on leg day). It is an approximation for a starting point, not his official
 * program. They are ordinary routines owned by the user, who can change or delete them.
 *
 * <p>Exercises are built-ins from V3__builtin_exercise_catalog.sql, whose IDs never change.
 * Reps are targets; weights are left open because they depend on the lifter.
 */
public final class StarterRoutines {

    private StarterRoutines() {}

    private static final String NOTES = "Push/pull/legs in the style of Chris Bumstead's split. Run it "
            + "push, pull, legs, rest, and repeat. Reps are targets: pick a weight that leaves one or two "
            + "reps in the tank on the last set, and add weight once you hit every target.";

    public static List<RoutineData> pushPullLegs() {
        return List.of(
                new RoutineData("Day 1: Push", NOTES, List.of(
                        exercise("06fb9955-5685-5ac0-95f3-10c22d199ef4", 150, 1, 3, 8),    // Incline Bench Press (Dumbbell)
                        exercise("b3cdc9aa-7f89-563e-923b-f957994c10db", 150, 0, 3, 8),    // Bench Press (Barbell)
                        exercise("5113cf5e-f798-5c85-ba0d-6a6c2c3bd879", 90, 0, 3, 12),    // Chest Fly (Machine)
                        exercise("6c4d3471-e75b-54d8-99c0-65246b43081d", 120, 0, 3, 10),   // Shoulder Press (Dumbbell)
                        exercise("89007678-5938-5220-aeb4-da7f7821caee", 60, 0, 3, 15),    // Lateral Raise (Cable)
                        exercise("b4535def-d229-5032-94b7-adbec8b661b3", 60, 0, 3, 12),    // Triceps Pushdown (Cable)
                        exercise("c1d21449-e0e7-538c-8367-4d865084f17a", 60, 0, 3, 12))),  // Overhead Triceps Extension (Dumbbell)
                new RoutineData("Day 2: Pull", NOTES, List.of(
                        exercise("efdb2575-6fc4-541f-8935-ec750b5bffaf", 120, 0, 3, 8),    // Pull Up
                        exercise("6c9fed43-421a-5034-826d-8fc6774ad8b1", 150, 1, 3, 8),    // Bent Over Row (Barbell)
                        exercise("d74689e8-e4ac-556d-8181-4e9bea1e5376", 90, 0, 3, 10),    // Lat Pulldown (Cable)
                        exercise("06d0e7ad-e587-5a56-bac4-f9cc04b2690d", 90, 0, 3, 10),    // Seated Cable Row
                        exercise("85513633-9f4d-59f5-94a9-12f45be694a9", 60, 0, 3, 15),    // Face Pull (Cable)
                        exercise("9c0ed8be-0ced-5209-b341-fe20ef83cffc", 60, 0, 3, 10),    // Bicep Curl (Barbell)
                        exercise("c6fc9048-5ffe-51b0-bbeb-9f35dda6ddac", 60, 0, 3, 12))),  // Hammer Curl (Dumbbell)
                new RoutineData("Day 3: Legs", NOTES, List.of(
                        exercise("f9bcfac6-c50a-5acc-a497-247542d9d8b8", 90, 0, 3, 12),    // Leg Curl (Machine)
                        exercise("a8b6ea65-52ad-52b5-88b4-9f015b284405", 180, 2, 3, 6),    // Squat (Barbell)
                        exercise("ae88bba1-eeb5-5a5b-88c1-2d8b7a40059e", 150, 0, 3, 8),    // Romanian Deadlift (Barbell)
                        exercise("fd1fbe64-94ef-5385-b31b-65194bee5663", 120, 0, 3, 10),   // Leg Press (Machine)
                        exercise("38e9ed53-5cd1-5592-993b-4412f44f9777", 90, 0, 3, 10),    // Bulgarian Split Squat (Dumbbell)
                        exercise("3b2d56b6-6dd0-5b7c-89c2-cc3801ce0bb3", 60, 0, 3, 15),    // Leg Extension (Machine)
                        exercise("be2f8fb8-6709-5400-a397-5311cb9c7b76", 60, 0, 4, 12)))); // Standing Calf Raise (Machine)
    }

    /** Warm-ups of 10 reps, then working sets of {@code reps}. Weight left open. */
    private static RoutineExercise exercise(String id, int restSeconds, int warmups, int sets, int reps) {
        List<SetValues> planned = new ArrayList<>();
        for (int i = 0; i < warmups; i++) {
            planned.add(new SetValues(SetType.WARMUP, null, 10, null, null));
        }
        for (int i = 0; i < sets; i++) {
            planned.add(new SetValues(SetType.NORMAL, null, reps, null, null));
        }
        return new RoutineExercise(UUID.fromString(id), null, restSeconds, "", planned);
    }
}
