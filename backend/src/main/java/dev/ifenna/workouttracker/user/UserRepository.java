package dev.ifenna.workouttracker.user;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

/**
 * Spring Data generates the implementation at startup.
 * JpaRepository<User, UUID> gives save, findById, findAll, delete, paging...
 * Method names are parsed into queries:
 *   findByEmail   -> SELECT ... WHERE email = ?
 *   existsByEmail -> SELECT COUNT(*) > 0 ... WHERE email = ?
 */
public interface UserRepository extends JpaRepository<User, UUID> {

    Optional<User> findByEmail(String email);   // Optional = "may not exist", no nulls

    boolean existsByEmail(String email);
}