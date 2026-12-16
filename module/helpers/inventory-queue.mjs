// One queue for every inventory and purse write on this client. Item trades, services,
// ground items and the party's reconstruction purchases each read a balance or a stack
// and write it back, so they run one at a time.
let pending = Promise.resolve();
export function withInventoryTransaction(fn) {
  const job = pending.then(fn);
  pending = job.catch(() => {});
  return job;
}
