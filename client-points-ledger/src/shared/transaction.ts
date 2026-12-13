/** Runs work atomically: everything done through the given repositories commits or rolls back together. */
export type TransactionRunner<Repos> = <T>(work: (repos: Repos) => Promise<T>) => Promise<T>;
