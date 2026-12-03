import { describe, expect, it } from "vitest";
import {
  convertSimulationPhaseTickBetweenRates,
  convertSimulationPhaseTickBetweenRatesExact,
} from "@/simulation/contracts/tick-rate";

describe("Factorio Dense tick rate", () => {
  it("converts phase-anchored Dense tick coordinates between 4 TPS and 2 TPS", () => {
    expect(convertSimulationPhaseTickBetweenRatesExact(1, 4, 2)).toBe(1);
    expect(convertSimulationPhaseTickBetweenRatesExact(3, 4, 2)).toBe(2);
    expect(convertSimulationPhaseTickBetweenRatesExact(2, 4, 2)).toBeNull();
    expect(convertSimulationPhaseTickBetweenRatesExact(2, 2, 4)).toBe(3);
    expect(convertSimulationPhaseTickBetweenRates(2, 4, 2)).toBe(1.5);
  });
});
