// TEST SUPPORT ONLY. Replica helpers for the storage tests (fake-indexeddb + in-memory Drive stand-in).
export * from './helpers.js';
import { Replica } from '../storage/replica.js';
import { MemoryDrive } from './support/memoryDrive.js';
const DRIVES = new WeakMap();
export const cloudFor = (factory) => {
  if (!DRIVES.has(factory)) DRIVES.set(factory, new MemoryDrive());
  return DRIVES.get(factory);
};
export const openR = (factory, name = 'zv', extra = {}) =>
  Replica.open(factory, name, { cloud: cloudFor(factory), ...extra });
