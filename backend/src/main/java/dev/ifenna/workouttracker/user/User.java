package dev.ifenna.workouttracker.user;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.Instant;
import java.util.UUID;

/**
 * JPA entity = a Java class mapped to a table row. Hibernate reads/writes it for us.
 * Entities are NEVER returned from controllers. We convert them to DTOs, so DB fields
 * like passwordHash can't leak and the DB schema can change without breaking the API.
 */
@Entity
@Table(name = "users")   // "user" is a reserved word in Postgres, hence plural
public class User {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)   // Hibernate generates a random UUID on persist
    private UUID id;

    @Column(nullable = false, unique = true)
    private String email;

    @Column(name = "password_hash", nullable = false)
    private String passwordHash;

    @Column(name = "display_name", nullable = false, length = 50)
    private String displayName;

    @Enumerated(EnumType.STRING)   // store "USER", not 0. Ordinals break if you reorder the enum.
    @Column(nullable = false, length = 20)
    private Role role;

    @CreationTimestamp             // Hibernate sets this on insert
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp               // Hibernate sets this on insert and every update
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** JPA requires a no-arg constructor; protected so app code can't create half-built users. */
    protected User() {
    }

    public User(String email, String passwordHash, String displayName, Role role) {
        this.email = email;
        this.passwordHash = passwordHash;
        this.displayName = displayName;
        this.role = role;
    }

    // Only getters: state changes go through intention-revealing methods (added when needed),
    // not public setters. This keeps the entity in a valid state.
    public UUID getId() { return id; }
    public String getEmail() { return email; }
    public String getPasswordHash() { return passwordHash; }
    public String getDisplayName() { return displayName; }
    public Role getRole() { return role; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}