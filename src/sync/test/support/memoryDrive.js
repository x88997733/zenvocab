// TEST SUPPORT ONLY. In-memory stand-in for the Drive appDataFolder. Not production code, never shipped to the app.
// All validation lives in ../../files.js; this class only holds files, injects listing faults, and builds listings.
import {
  checkFileForStore, countDeviceFiles, viewDevice, viewImports,
} from '../../files.js';

export { makeDeviceFile, makeImportFile, verifyOpsFile, opsDigest, IMPORT_NAME_RE } from '../../files.js';

export class MemoryDrive {
  constructor() {
    this.files = new Map();
    // Fault injection: the listing is unavailable or incomplete.
    this.faults = { listFail: false, listIncomplete: false };
  }

  listing() {
    if (this.faults.listFail) return { ok: false, reason: 'listing failed' };
    if (this.faults.listIncomplete) return { ok: false, reason: 'listing incomplete' };
    return { ok: true, files: this.files };
  }

  // Store a file under its name. Refuses invalid content and name collisions with different content.
  put(name, file) {
    const c = checkFileForStore(file);
    if (!c.ok) throw new Error('refuse to store invalid file: ' + c.reason);
    const prev = this.files.get(name);
    if (prev) {
      if (JSON.stringify(prev) === JSON.stringify(file)) return 'duplicate';
      throw new Error('name collision with different content: ' + name);
    }
    this.files.set(name, file);
    return 'stored';
  }

  listDeviceFiles(deviceId) { return countDeviceFiles(this.listing(), deviceId); }
  view(deviceId) { return viewDevice(this.listing(), deviceId); }
  importView() { return viewImports(this.listing()); }

  allOps() {
    const out = [];
    for (const f of this.files.values()) out.push(...f.ops);
    return out;
  }
}
