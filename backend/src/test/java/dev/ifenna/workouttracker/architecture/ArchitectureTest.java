package dev.ifenna.workouttracker.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

/** Keeps business rules free of frameworks, so they can be tested and changed in isolation. */
class ArchitectureTest {

    private static final String BASE = "dev.ifenna.workouttracker";
    private static final String[] FRAMEWORKS = {
        "org.springframework..", "jakarta..", "tools.jackson..", "com.fasterxml.jackson..", "java.sql..",
        "javax.sql..", "org.flywaydb.."
    };

    // TODO(sync PR): drop allowEmptyShould once domain and application have classes.
    private final JavaClasses classes = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages(BASE);

    @Test
    void domainUsesNoFrameworks() {
        noClasses().that().resideInAPackage(BASE + ".domain..")
                .should().dependOnClassesThat().resideInAnyPackage(FRAMEWORKS)
                .allowEmptyShould(true)
                .check(classes);
    }

    @Test
    void applicationUsesNoFrameworks() {
        noClasses().that().resideInAPackage(BASE + ".application..")
                .should().dependOnClassesThat().resideInAnyPackage(FRAMEWORKS)
                .allowEmptyShould(true)
                .check(classes);
    }

    @Test
    void domainDependsOnNothingAboveIt() {
        noClasses().that().resideInAPackage(BASE + ".domain..")
                .should().dependOnClassesThat().resideInAnyPackage(BASE + ".application..", BASE + ".adapter..", BASE + ".config..")
                .allowEmptyShould(true)
                .check(classes);
    }

    @Test
    void applicationDoesNotReachIntoAdapters() {
        noClasses().that().resideInAPackage(BASE + ".application..")
                .should().dependOnClassesThat().resideInAnyPackage(BASE + ".adapter..", BASE + ".config..")
                .allowEmptyShould(true)
                .check(classes);
    }
}
