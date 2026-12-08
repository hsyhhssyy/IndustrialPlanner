export type LaunchState =
  | "INITIALIZING"
  | "DISCOVERING"
  | "INSTANCE_FOUND"
  | "DELIVERING"
  | "WAITING_ACK"
  | "FOCUSING"
  | "COMPLETED"
  | "FALLBACK"
  | "FAILED";

export type TerminalLaunchState = "COMPLETED" | "FALLBACK" | "FAILED";

export interface LaunchStateTransition {
  readonly from: LaunchState | null;
  readonly to: LaunchState;
  readonly timestamp: number;
  readonly reason?: string;
}

export type LaunchStateListener = (
  state: LaunchState,
  transition: LaunchStateTransition,
) => void;

const TERMINAL_LAUNCH_STATES: ReadonlySet<LaunchState> = new Set([
  "COMPLETED",
  "FALLBACK",
  "FAILED",
]);

const LEGAL_TRANSITIONS: Readonly<Record<LaunchState, readonly LaunchState[]>> = {
  INITIALIZING: ["DISCOVERING", "FALLBACK", "FAILED"],
  DISCOVERING: ["INSTANCE_FOUND", "FALLBACK", "FAILED"],
  INSTANCE_FOUND: ["DELIVERING", "WAITING_ACK", "FALLBACK", "FAILED"],
  DELIVERING: ["WAITING_ACK", "FOCUSING", "COMPLETED", "FALLBACK", "FAILED"],
  WAITING_ACK: ["FOCUSING", "COMPLETED", "FAILED"],
  FOCUSING: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FALLBACK: [],
  FAILED: [],
};

export interface LaunchStateMachineOptions {
  readonly now?: () => number;
  readonly initialState?: LaunchState;
}

export class LaunchStateMachine {
  private state: LaunchState;
  private readonly history: LaunchStateTransition[] = [];
  private readonly listeners = new Set<LaunchStateListener>();
  private readonly now: () => number;
  private disposed = false;

  public constructor(options?: LaunchStateMachineOptions) {
    this.now = options?.now ?? (() => Date.now());
    const initial = options?.initialState ?? "INITIALIZING";
    this.state = initial;
    this.history.push({
      from: null,
      to: initial,
      timestamp: this.now(),
      reason: "init",
    });
  }

  public getState(): LaunchState {
    return this.state;
  }

  public getHistory(): readonly LaunchStateTransition[] {
    return [...this.history];
  }

  public isTerminal(): boolean {
    return TERMINAL_LAUNCH_STATES.has(this.state);
  }

  public canTransitionTo(nextState: LaunchState): boolean {
    if (this.disposed) {
      return false;
    }
    return LEGAL_TRANSITIONS[this.state].includes(nextState);
  }

  public transition(nextState: LaunchState, reason?: string): LaunchStateTransition {
    if (this.disposed) {
      throw new Error(`LaunchStateMachine is disposed; cannot transition to ${nextState}`);
    }

    if (!this.canTransitionTo(nextState)) {
      throw new Error(`Illegal launch state transition: ${this.state} -> ${nextState}`);
    }

    const record: LaunchStateTransition = {
      from: this.state,
      to: nextState,
      timestamp: this.now(),
      reason,
    };
    this.state = nextState;
    this.history.push(record);

    for (const listener of [...this.listeners]) {
      listener(nextState, record);
    }

    return record;
  }

  public subscribe(listener: LaunchStateListener): () => void {
    if (this.disposed) {
      return () => {};
    }

    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
