package dev.ifenna.workouttracker.domain.sync;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.domain.sync.CurrentState.Absent;
import dev.ifenna.workouttracker.domain.sync.CurrentState.BuiltIn;
import dev.ifenna.workouttracker.domain.sync.CurrentState.Live;
import dev.ifenna.workouttracker.domain.sync.CurrentState.OwnedByOther;
import dev.ifenna.workouttracker.domain.sync.CurrentState.Tombstone;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** One row per line of the conflict table in docs/sync-protocol.md. */
class ConflictRulesTest {

    static Stream<Arguments> table() {
        return Stream.of(
                Arguments.of(Operation.CREATE, null, new Absent(), new Decision.Insert()),
                Arguments.of(Operation.CREATE, null, new Live(3), new Decision.Conflict(ConflictReason.ALREADY_EXISTS)),
                Arguments.of(Operation.CREATE, null, new Tombstone(3), new Decision.Conflict(ConflictReason.ALREADY_EXISTS)),
                Arguments.of(Operation.CREATE, null, new OwnedByOther(), new Decision.Reject(RejectionCode.ID_TAKEN, "entity_id is already in use")),
                Arguments.of(Operation.CREATE, null, new BuiltIn(), new Decision.Reject(RejectionCode.ID_TAKEN, "entity_id is already in use")),

                Arguments.of(Operation.UPDATE, 1, new Absent(), new Decision.Conflict(ConflictReason.NOT_FOUND)),
                Arguments.of(Operation.UPDATE, 1, new OwnedByOther(), new Decision.Conflict(ConflictReason.NOT_FOUND)),
                Arguments.of(Operation.UPDATE, 3, new Live(3), new Decision.Replace(4)),
                Arguments.of(Operation.UPDATE, 2, new Live(3), new Decision.Conflict(ConflictReason.VERSION_MISMATCH)),
                Arguments.of(Operation.UPDATE, 4, new Live(3), new Decision.Conflict(ConflictReason.VERSION_MISMATCH)),
                Arguments.of(Operation.UPDATE, 3, new Tombstone(3), new Decision.Replace(4)),
                Arguments.of(Operation.UPDATE, 2, new Tombstone(3), new Decision.Conflict(ConflictReason.DELETED)),
                Arguments.of(Operation.UPDATE, 1, new BuiltIn(), new Decision.Reject(RejectionCode.READ_ONLY, "built-in exercises can't be changed")),

                Arguments.of(Operation.DELETE, 1, new Absent(), new Decision.NoChange(null)),
                Arguments.of(Operation.DELETE, 1, new OwnedByOther(), new Decision.NoChange(null)),
                Arguments.of(Operation.DELETE, 1, new Tombstone(5), new Decision.NoChange(5)),
                Arguments.of(Operation.DELETE, 3, new Live(3), new Decision.Delete(4)),
                Arguments.of(Operation.DELETE, 2, new Live(3), new Decision.Conflict(ConflictReason.VERSION_MISMATCH)),
                Arguments.of(Operation.DELETE, 1, new BuiltIn(), new Decision.Reject(RejectionCode.READ_ONLY, "built-in exercises can't be changed")));
    }

    @ParameterizedTest(name = "{0} base={1} on {2} -> {3}")
    @MethodSource("table")
    void decides(Operation operation, Integer baseVersion, CurrentState current, Decision expected) {
        assertThat(ConflictRules.decide(operation, baseVersion, current)).isEqualTo(expected);
    }
}
