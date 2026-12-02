import {
  MOVED_FIXTURES_TEXTS,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  movedFixturesHoursLeft,
} from "@fantappero/contracts";
import type { MovedFixturesCopy } from "./movedFixtures";

/** I testi e le funzioni del patto dei dati (`@fantappero/contracts`), nella forma che usa `movedFixtures.ts`. */
export const MOVED_FIXTURES_COPY: MovedFixturesCopy = {
  texts: MOVED_FIXTURES_TEXTS,
  policyTexts: MOVED_FIXTURE_POLICY_TEXTS,
  policies: MOVED_FIXTURE_POLICIES,
  hoursLeft: movedFixturesHoursLeft,
};
