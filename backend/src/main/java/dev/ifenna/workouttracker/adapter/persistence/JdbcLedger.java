package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.Mutation;
import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import dev.ifenna.workouttracker.domain.sync.MutationResult;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcLedger implements SyncPorts.Ledger {

    private final JdbcClient jdbc;
    private final SyncJson json;

    JdbcLedger(JdbcClient jdbc, SyncJson json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    @Override
    public Optional<Entry> find(UUID userId, UUID mutationId) {
        return jdbc.sql("SELECT entity_type, payload_hash, result::text AS result FROM sync_mutations WHERE user_id = ? AND mutation_id = ?")
                .params(userId, mutationId)
                .query((rs, row) -> {
                    EntityType entity = WireName.parse(EntityType.class, rs.getString("entity_type")).orElseThrow();
                    return new Entry(rs.getBytes("payload_hash"), json.readResult(rs.getString("result"), entity));
                })
                .optional();
    }

    @Override
    public void record(UUID userId, UUID clientId, Mutation mutation, MutationResult result) {
        jdbc.sql("""
                INSERT INTO sync_mutations (user_id, mutation_id, client_id, entity_type, entity_id, operation,
                                            base_version, payload_hash, status, result)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)""")
                .params(userId, mutation.mutationId(), clientId, mutation.entity().wireName(), mutation.entityId(),
                        mutation.operation().wireName(), mutation.baseVersion(), mutation.payloadHash(),
                        result.status().name(), json.toJson(json.write(result)))
                .update();
    }
}
