/**
 * Property test settings: a fixed seed and few runs locally (each property finishes within a second or two), ten times
 * as many under CI. fast-check prints the seed and path of a failing run, which reproduce it.
 * @param {number} seed @param {number} localRuns
 */
export const propertySettings = (seed, localRuns) => ({ seed, numRuns: process.env.CI ? localRuns * 10 : localRuns });
