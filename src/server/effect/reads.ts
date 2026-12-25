/** Several queries, none of them sent yet. */
type Reads<A extends unknown[]> = { [K in keyof A]: () => PromiseLike<A[K]> };
/** In which order a read sends the queries that do not need each other's answer. */
export type ReadOrder = <A extends unknown[]>(...reads: Reads<A>) => Promise<A>;

/**
 * Only for `Db.run`. Each query takes a connection of its own, so the answers can be of
 * different moments. A write that depends on them reads again after its lock.
 */
export const atOnce: ReadOrder = <A extends unknown[]>(...reads: Reads<A>) =>
  Promise.all(reads.map((read) => read())) as Promise<A>;

/** For `Tx.run` too: a transaction has one client. See ADR 0012. */
export const inTurn: ReadOrder = async <A extends unknown[]>(...reads: Reads<A>) => {
  const answers: unknown[] = [];
  for (const read of reads) answers.push(await read());
  return answers as A;
};
