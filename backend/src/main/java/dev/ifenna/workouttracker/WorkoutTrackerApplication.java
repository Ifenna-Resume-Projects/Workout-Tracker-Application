package dev.ifenna.workouttracker;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Entry point. @SpringBootApplication = 
 * - @Configuration: this class can define beans
 * - @EnableAutoConfiguration: Boot configures things based on the classpath
 *   (sees Postgres driver -> creates DataSource, sees Flyway -> runs migrations...)
 * - @ComponentScan: finds @Service/@RestController/etc. in this package and sub-packages
 *   That is why every module lives UNDER dev.ifenna.workouttracker
 */

@SpringBootApplication
public class WorkoutTrackerApplication {

	public static void main(String[] args) {
		SpringApplication.run(WorkoutTrackerApplication.class, args);
	}

}
