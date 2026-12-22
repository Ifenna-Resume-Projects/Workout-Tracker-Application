package dev.ifenna.workouttracker.domain.routine;

import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The routines every new account starts with: a six-day push/pull/legs split (A and B days) in the style Chris
 * Bumstead has shared publicly (compound lifts first, then machine and cable work, hamstrings
 * before squats on leg day). It is an approximation for a starting point, not his official
 * program. They are ordinary routines owned by the user, who can change or delete them.
 *
 * <p>Exercises are built-ins from V3__builtin_exercise_catalog.sql, whose IDs never change.
 * Reps are targets; weights are left open because they depend on the lifter.
 */
public final class StarterRoutines {

    private StarterRoutines() {}

    /**
     * Bump when the routines below change in a way existing accounts should get: on its next
     * start the server gives every account below this version the new set (see
     * StarterRoutineSetup.upgrade). 1: three routines, no folder. 2: the six-day split.
     */
    public static final int VERSION = 2;

    /** The folder they appear under. */
    public static final String FOLDER = "Default routines";

    /** Version 1's routines. An account that never edited one gets it replaced by the new set. */
    public static final List<String> VERSION_1_NAMES = List.of("Day 1: Push", "Day 2: Pull", "Day 3: Legs");

    /** Working sets per exercise, after any warm-ups. */
    static final int WORKING_SETS = 4;

    private static final String NOTES = "Six-day push/pull/legs in the style of Chris Bumstead's split: "
            + "push A, pull A, legs A, push B, pull B, legs B, then a rest day. A days lead with chest, "
            + "back width and quads; B days with shoulders, back thickness and hamstrings. Reps are targets: "
            + "pick a weight that leaves one or two reps in the tank on the last set, and add weight once "
            + "you hit every target.";

    public static List<RoutineData> pushPullLegs() {
        return List.of(
                new RoutineData("Day 1: Push A", NOTES, FOLDER, List.of(
                        exercise("06fb9955-5685-5ac0-95f3-10c22d199ef4", 150, 1, 8),    // Incline Bench Press (Dumbbell)
                        exercise("b3cdc9aa-7f89-563e-923b-f957994c10db", 150, 0, 8),    // Bench Press (Barbell)
                        exercise("5113cf5e-f798-5c85-ba0d-6a6c2c3bd879", 90, 0, 12),    // Chest Fly (Machine)
                        exercise("6c4d3471-e75b-54d8-99c0-65246b43081d", 120, 0, 10),   // Shoulder Press (Dumbbell)
                        exercise("89007678-5938-5220-aeb4-da7f7821caee", 60, 0, 15),    // Lateral Raise (Cable)
                        exercise("b4535def-d229-5032-94b7-adbec8b661b3", 60, 0, 12),    // Triceps Pushdown (Cable)
                        exercise("c1d21449-e0e7-538c-8367-4d865084f17a", 60, 0, 12))),  // Overhead Triceps Extension (Dumbbell)
                new RoutineData("Day 2: Pull A", NOTES, FOLDER, List.of(
                        exercise("efdb2575-6fc4-541f-8935-ec750b5bffaf", 120, 0, 8),    // Pull Up
                        exercise("d74689e8-e4ac-556d-8181-4e9bea1e5376", 90, 1, 10),    // Lat Pulldown (Cable)
                        exercise("06d0e7ad-e587-5a56-bac4-f9cc04b2690d", 90, 0, 10),    // Seated Cable Row
                        exercise("85513633-9f4d-59f5-94a9-12f45be694a9", 60, 0, 15),    // Face Pull (Cable)
                        exercise("9c0ed8be-0ced-5209-b341-fe20ef83cffc", 60, 0, 10),    // Bicep Curl (Barbell)
                        exercise("c6fc9048-5ffe-51b0-bbeb-9f35dda6ddac", 60, 0, 12))),  // Hammer Curl (Dumbbell)
                new RoutineData("Day 3: Legs A", NOTES, FOLDER, List.of(
                        exercise("3b2d56b6-6dd0-5b7c-89c2-cc3801ce0bb3", 60, 0, 15),    // Leg Extension (Machine)
                        exercise("a8b6ea65-52ad-52b5-88b4-9f015b284405", 180, 2, 6),    // Squat (Barbell)
                        exercise("fd1fbe64-94ef-5385-b31b-65194bee5663", 120, 0, 10),   // Leg Press (Machine)
                        exercise("38e9ed53-5cd1-5592-993b-4412f44f9777", 90, 0, 10),    // Bulgarian Split Squat (Dumbbell)
                        exercise("f9bcfac6-c50a-5acc-a497-247542d9d8b8", 90, 0, 12),    // Leg Curl (Machine)
                        exercise("be2f8fb8-6709-5400-a397-5311cb9c7b76", 60, 0, 12))),  // Standing Calf Raise (Machine)
                new RoutineData("Day 4: Push B", NOTES, FOLDER, List.of(
                        exercise("6c31518a-7845-513a-8176-f1c22d101b38", 150, 1, 6),    // Overhead Press (Barbell)
                        exercise("2e67d1d2-0ae4-5575-8b90-d623ef9a6b06", 150, 0, 8),    // Incline Bench Press (Barbell)
                        exercise("53f0d329-fa29-558e-a6a4-33aade48a5b6", 60, 0, 15),    // Lateral Raise (Dumbbell)
                        exercise("ec177aa1-63dc-5512-8e0b-87873c05fd1a", 90, 0, 12),    // Cable Crossover
                        exercise("e02cc7f3-d46e-54e8-a7ef-6744776dc508", 90, 0, 10),    // Chest Dip
                        exercise("1c65f0c5-ae24-54cc-9938-e90185383747", 90, 0, 10))),  // Skull Crusher (Barbell)
                new RoutineData("Day 5: Pull B", NOTES, FOLDER, List.of(
                        exercise("631197a7-df1b-52e2-aa27-df45fa9c8d0e", 180, 2, 5),    // Deadlift (Barbell)
                        exercise("b15affa5-3baf-548c-ac24-d230c5065e66", 120, 0, 8),    // T Bar Row
                        exercise("6462d955-09c7-5b5d-90ac-92c1bacf4047", 90, 0, 10),    // Dumbbell Row
                        exercise("e76d9c3a-5d8b-5b06-bb03-c62ad3546d9d", 60, 0, 15),    // Rear Delt Fly (Dumbbell)
                        exercise("aefba9dc-0da4-5ee7-9af2-555a85754343", 60, 0, 12),    // Shrug (Dumbbell)
                        exercise("82580f9a-2053-5f66-ab9a-34b4ec95a7ec", 60, 0, 12))),  // Preacher Curl (Machine)
                new RoutineData("Day 6: Legs B", NOTES, FOLDER, List.of(
                        exercise("f9bcfac6-c50a-5acc-a497-247542d9d8b8", 90, 0, 12),    // Leg Curl (Machine), hamstrings first
                        exercise("ae88bba1-eeb5-5a5b-88c1-2d8b7a40059e", 150, 1, 8),    // Romanian Deadlift (Barbell)
                        exercise("e04ac62f-5ea1-5c73-b2ec-1c8e4f63bda9", 120, 0, 10),   // Hip Thrust (Barbell)
                        exercise("45cd2e47-110f-53e7-8038-e5eb771771ce", 150, 1, 8),    // Front Squat (Barbell)
                        exercise("abfcc5cf-5753-501c-bd17-1c2745cc2132", 90, 0, 12),    // Lunge (Dumbbell)
                        exercise("b5c855f1-1365-5648-86a3-e55868d1a9d2", 60, 0, 15)))); // Seated Calf Raise (Machine)
    }

    /** Warm-ups of 10 reps, then {@link #WORKING_SETS} working sets of {@code reps}. Weight left open. */
    private static RoutineExercise exercise(String id, int restSeconds, int warmups, int reps) {
        List<SetValues> planned = new ArrayList<>();
        for (int i = 0; i < warmups; i++) {
            planned.add(new SetValues(SetType.WARMUP, null, 10, null, null));
        }
        for (int i = 0; i < WORKING_SETS; i++) {
            planned.add(new SetValues(SetType.NORMAL, null, reps, null, null));
        }
        return new RoutineExercise(UUID.fromString(id), null, restSeconds, "", planned);
    }
}
