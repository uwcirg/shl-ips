// Base URL of the code systems and extension definitions this app defines. Kept in its own module
// so config files that need it don't import each other (tests mock '$lib/config/config' with only
// the constants they use).
export const SYSTEM_BASE = 'http://fhir.wahealthsummary.cirg.uw.edu';
