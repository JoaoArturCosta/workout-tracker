export type LocalErrorCode =
  /** Nothing of the workout is stored here yet. */
  | "NOT_LOADED"
  /** The server refused an earlier change, which must be resolved first. */
  | "BLOCKED"
  | "NOT_CONTROLLING"
  | "WRONG_ACCOUNT"
  /** This device could not read or save. */
  | "STORAGE";

/** This device may not do what was asked. `message` is for the log. */
export class LocalWorkoutError extends Error {
  constructor(
    readonly code: LocalErrorCode,
    message: string
  ) {
    super(message);
    this.name = "LocalWorkoutError";
  }
}
